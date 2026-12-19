import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  cardPartitionKey,
  cardSortKey,
  type ActiveAssignment,
  type CardRecord,
  type ComposerRepository,
  type MediaStorage,
  type ObjectMetadata,
} from './types';

function isConditionalCheckFailed(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: string }).name === 'ConditionalCheckFailedException'
  );
}

function isS3NotFound(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404;
}

export function createDynamoComposerRepository(options: {
  tableName: string;
  region?: string;
  client?: DynamoDBDocumentClient;
}): ComposerRepository {
  const docClient =
    options.client ??
    DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: options.region ?? process.env.AWS_REGION ?? 'ap-south-1' }),
      { marshallOptions: { removeUndefinedValues: false } }
    );
  const { tableName } = options;

  return {
    async getActiveAssignment(roomId: string, giverId: string): Promise<ActiveAssignment | null> {
      const pk = cardPartitionKey(roomId);
      const assignRes = await docClient.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: pk, SK: `ASSIGN#GIVER#${giverId}` },
        })
      );

      const assign = assignRes.Item as
        | {
            assignmentId: string;
            giverId: string;
            recipientId: string;
            recipientName?: string;
            recipientWishlist?: string | null;
            status?: string;
          }
        | undefined;

      if (!assign || (assign.status && assign.status !== 'ACTIVE')) {
        return null;
      }

      // If Person 2 didn't copy recipientName/wishlist onto the assignment record, fetch from MEMBER#
      let recipientName = assign.recipientName;
      let recipientWishlist = assign.recipientWishlist ?? null;
      if (!recipientName) {
        const memberRes = await docClient.send(
          new GetCommand({
            TableName: tableName,
            Key: { PK: pk, SK: `MEMBER#${assign.recipientId}` },
          })
        );
        const member = memberRes.Item as
          | { displayName?: string; wishlist?: string | null }
          | undefined;
        recipientName = member?.displayName ?? 'Your match';
        recipientWishlist = member?.wishlist ?? null;
      }

      return {
        assignmentId: assign.assignmentId,
        giverId: assign.giverId,
        recipientId: assign.recipientId,
        recipientName,
        recipientWishlist,
      };
    },

    async getCard(roomId: string, assignmentId: string): Promise<CardRecord | null> {
      const res = await docClient.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: cardPartitionKey(roomId), SK: cardSortKey(assignmentId) },
        })
      );
      if (!res.Item) return null;
      const { PK: _pk, SK: _sk, ...card } = res.Item;
      return card as CardRecord;
    },

    async putDraftConditional(card: CardRecord, expectedVersion: number): Promise<boolean> {
      try {
        await docClient.send(
          new PutCommand({
            TableName: tableName,
            Item: {
              PK: cardPartitionKey(card.roomId),
              SK: cardSortKey(card.assignmentId),
              ...card,
            },
            // Only write if brand-new (version 0) or matching expectedVersion AND not SEALED
            ConditionExpression:
              expectedVersion === 0
                ? 'attribute_not_exists(PK)'
                : '#version = :expected AND #status <> :sealed',
            ExpressionAttributeNames:
              expectedVersion === 0
                ? undefined
                : { '#version': 'version', '#status': 'status' },
            ExpressionAttributeValues:
              expectedVersion === 0
                ? undefined
                : { ':expected': expectedVersion, ':sealed': 'SEALED' },
          })
        );
        return true;
      } catch (err) {
        if (isConditionalCheckFailed(err)) return false;
        throw err;
      }
    },

    async sealCardConditional(card: CardRecord, expectedVersion: number): Promise<boolean> {
      try {
        await docClient.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: cardPartitionKey(card.roomId), SK: cardSortKey(card.assignmentId) },
            UpdateExpression:
              'SET #status = :sealed, #version = :nextVersion, photoKey = :photoKey, photoMime = :photoMime, pendingPhotoKey = :nullVal, updatedAt = :updatedAt, sealedAt = :sealedAt',
            ConditionExpression: '#status = :draft AND #version = :expectedVersion',
            ExpressionAttributeNames: {
              '#status': 'status',
              '#version': 'version',
            },
            ExpressionAttributeValues: {
              ':draft': 'DRAFT',
              ':sealed': 'SEALED',
              ':expectedVersion': expectedVersion,
              ':nextVersion': card.version,
              ':photoKey': card.photoKey,
              ':photoMime': card.photoMime,
              ':nullVal': null,
              ':updatedAt': card.updatedAt,
              ':sealedAt': card.sealedAt,
            },
          })
        );
        return true;
      } catch (err) {
        if (isConditionalCheckFailed(err)) return false;
        throw err;
      }
    },
  };
}

export function createS3MediaStorage(options: {
  bucketName: string;
  region?: string;
  client?: S3Client;
}): MediaStorage {
  const s3 =
    options.client ??
    new S3Client({ region: options.region ?? process.env.AWS_REGION ?? 'ap-south-1' });
  const { bucketName } = options;

  return {
    async createPresignedPutUrl(
      objectKey: string,
      contentType: string,
      expiresInSeconds: number
    ): Promise<string> {
      const command = new PutObjectCommand({
        Bucket: bucketName,
        Key: objectKey,
        ContentType: contentType,
      });
      return getSignedUrl(s3, command, { expiresIn: expiresInSeconds });
    },

    async createPresignedGetUrl(objectKey: string, expiresInSeconds: number): Promise<string> {
      const command = new GetObjectCommand({
        Bucket: bucketName,
        Key: objectKey,
      });
      return getSignedUrl(s3, command, { expiresIn: expiresInSeconds });
    },

    async headObject(objectKey: string): Promise<ObjectMetadata | null> {
      try {
        const res = await s3.send(
          new HeadObjectCommand({
            Bucket: bucketName,
            Key: objectKey,
          })
        );
        return {
          contentLength: res.ContentLength ?? 0,
          contentType: res.ContentType ?? '',
        };
      } catch (err) {
        if (isS3NotFound(err)) return null;
        throw err;
      }
    },
  };
}
