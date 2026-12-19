import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { Exclusions, UserId } from '../types';
import {
  ROOM_META_SK,
  buildIncomingAssignmentItem,
  buildOutgoingAssignmentItem,
  cardSortKey,
  exclusionsSortKey,
  incomingAssignmentSortKey,
  mapDynamoAssignment,
  mapDynamoCardSnapshot,
  mapDynamoExclusions,
  mapDynamoMember,
  mapDynamoRoom,
  memberSortKey,
  outgoingAssignmentSortKey,
  roomPartitionKey,
} from './dynamoMappers';
import type {
  AssignmentRecord,
  CardSnapshot,
  CommitDrawCommand,
  CommitRepairCommand,
  MatchingMember,
  MatchingRepository,
  MatchingRoom,
  MatchingSnapshot,
  RepositoryCommitResult,
  SaveExclusionsCommand,
} from './matchingRepository';

export const DYNAMODB_MAX_TRANSACTION_ITEMS = 100;
export const DEFAULT_AWS_REGION = 'ap-south-1';

export type MatchingRepositoryErrorKind =
  | 'CONFIGURATION'
  | 'INVALID_DATA'
  | 'INVALID_TRANSACTION'
  | 'ACCESS_DENIED'
  | 'THROTTLED'
  | 'INFRASTRUCTURE';

/**
 * Typed non-conflict error raised by DynamoDBMatchingRepository.
 * Public messages never leak pairings, personal data, credentials, or AWS internals.
 */
export class MatchingRepositoryError extends Error {
  readonly kind: MatchingRepositoryErrorKind;
  readonly awsErrorName?: string;
  readonly cancellationCodes?: readonly string[];

  constructor(
    kind: MatchingRepositoryErrorKind,
    message: string,
    diagnostics?: {
      awsErrorName?: string;
      cancellationCodes?: readonly string[];
    }
  ) {
    super(message);
    this.name = 'MatchingRepositoryError';
    this.kind = kind;
    this.awsErrorName = diagnostics?.awsErrorName;
    this.cancellationCodes = diagnostics?.cancellationCodes;
  }
}

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

const SNAPSHOT_PROJECTION = [
  'PK',
  'SK',
  'roomId',
  'hostId',
  '#phase',
  '#version',
  'revealAt',
  'memberCount',
  'userId',
  'displayName',
  'wishlist',
  '#status',
  'giverId',
  'excludedUserIds',
  'assignmentId',
  'recipientId',
  'reassigned',
  'recipientName',
  'recipientWishlist',
].join(', ');

const SNAPSHOT_ATTR_NAMES = {
  '#phase': 'phase',
  '#version': 'version',
  '#status': 'status',
};

let cachedRegion: string | undefined;
let cachedDocClient: DynamoDBDocumentClient | undefined;

function getDefaultDocClient(region?: string): DynamoDBDocumentClient {
  const resolvedRegion = region ?? process.env.AWS_REGION ?? DEFAULT_AWS_REGION;
  if (!cachedDocClient || cachedRegion !== resolvedRegion) {
    cachedRegion = resolvedRegion;
    cachedDocClient = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: resolvedRegion }),
      { marshallOptions: { removeUndefinedValues: true } }
    );
  }
  return cachedDocClient;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractTransactionItemKey(item: TransactItem): { pk: string; sk: string } | null {
  const rawKey =
    item.Put?.Item ??
    item.Update?.Key ??
    item.Delete?.Key ??
    item.ConditionCheck?.Key;

  if (!isPlainRecord(rawKey)) return null;
  const pk = rawKey.PK;
  const sk = rawKey.SK;
  if (typeof pk !== 'string' || typeof sk !== 'string') return null;
  return { pk, sk };
}

/**
 * Verifies every transaction action targets a unique (PK, SK) pair and respects
 * DynamoDB's TransactWriteItems limit before sending the command.
 */
export function assertValidTransactionItems(items: readonly TransactItem[]): void {
  if (items.length === 0) {
    throw new MatchingRepositoryError(
      'INVALID_TRANSACTION',
      'Transaction must contain at least one action.'
    );
  }

  if (items.length > DYNAMODB_MAX_TRANSACTION_ITEMS) {
    throw new MatchingRepositoryError(
      'INVALID_TRANSACTION',
      `Transaction action count (${items.length}) exceeds DynamoDB limit (${DYNAMODB_MAX_TRANSACTION_ITEMS}).`
    );
  }

  const seenKeys = new Set<string>();
  for (const item of items) {
    const key = extractTransactionItemKey(item);
    if (!key) {
      throw new MatchingRepositoryError(
        'INVALID_TRANSACTION',
        'Transaction item is missing valid PK/SK keys.'
      );
    }
    const composite = `${key.pk}\u0000${key.sk}`;
    if (seenKeys.has(composite)) {
      throw new MatchingRepositoryError(
        'INVALID_TRANSACTION',
        'Transaction contains multiple actions targeting the same item.'
      );
    }
    seenKeys.add(composite);
  }
}

interface AwsErrorLike {
  name?: string;
  CancellationReasons?: Array<{ Code?: string }>;
}

function asAwsError(err: unknown): AwsErrorLike {
  if (typeof err !== 'object' || err === null) return {};
  const record = err as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name : undefined;
  const rawReasons = record.CancellationReasons;
  const CancellationReasons = Array.isArray(rawReasons)
    ? rawReasons
        .filter(isPlainRecord)
        .map((r) => ({ Code: typeof r.Code === 'string' ? r.Code : undefined }))
    : undefined;
  return { name, CancellationReasons };
}

function classifyReadError(err: unknown): MatchingRepositoryError {
  if (err instanceof MatchingRepositoryError) return err;
  const { name } = asAwsError(err);

  if (name === 'AccessDeniedException' || name === 'UnrecognizedClientException') {
    return new MatchingRepositoryError('ACCESS_DENIED', 'Database access denied.', {
      awsErrorName: name,
    });
  }
  if (
    name === 'ProvisionedThroughputExceededException' ||
    name === 'ThrottlingException' ||
    name === 'RequestLimitExceeded'
  ) {
    return new MatchingRepositoryError(
      'THROTTLED',
      'Database throughput exceeded. Please retry.',
      { awsErrorName: name }
    );
  }
  if (name === 'ValidationException') {
    return new MatchingRepositoryError('INVALID_TRANSACTION', 'Invalid database query.', {
      awsErrorName: name,
    });
  }

  return new MatchingRepositoryError('INFRASTRUCTURE', 'Database read failed.', {
    awsErrorName: name,
  });
}

function handleTransactionError(
  err: unknown,
  conflictMessage: string
): RepositoryCommitResult {
  if (err instanceof MatchingRepositoryError) {
    throw err;
  }

  const { name, CancellationReasons } = asAwsError(err);

  if (name === 'ConditionalCheckFailedException') {
    return { ok: false, reason: 'CONFLICT', message: conflictMessage };
  }

  if (name === 'TransactionCanceledException') {
    const codes = (CancellationReasons ?? [])
      .map((r) => r.Code)
      .filter((code): code is string => typeof code === 'string' && code !== 'None');

    if (
      codes.length > 0 &&
      codes.every((c) => c === 'ConditionalCheckFailed' || c === 'TransactionConflict')
    ) {
      return { ok: false, reason: 'CONFLICT', message: conflictMessage };
    }

    if (codes.some((c) => c === 'ValidationError')) {
      throw new MatchingRepositoryError(
        'INVALID_TRANSACTION',
        'Invalid database transaction.',
        { awsErrorName: name, cancellationCodes: codes }
      );
    }

    if (codes.some((c) => c === 'ProvisionedThroughputExceeded' || c === 'ThrottlingError')) {
      throw new MatchingRepositoryError(
        'THROTTLED',
        'Database throughput exceeded. Please retry.',
        { awsErrorName: name, cancellationCodes: codes }
      );
    }

    throw new MatchingRepositoryError('INFRASTRUCTURE', 'Database transaction failed.', {
      awsErrorName: name,
      cancellationCodes: codes,
    });
  }

  if (name === 'AccessDeniedException' || name === 'UnrecognizedClientException') {
    throw new MatchingRepositoryError('ACCESS_DENIED', 'Database access denied.', {
      awsErrorName: name,
    });
  }

  if (
    name === 'ProvisionedThroughputExceededException' ||
    name === 'ThrottlingException' ||
    name === 'RequestLimitExceeded' ||
    name === 'TransactionInProgressException'
  ) {
    throw new MatchingRepositoryError(
      'THROTTLED',
      'Database request throttled or in progress. Please retry.',
      { awsErrorName: name }
    );
  }

  if (name === 'ValidationException') {
    throw new MatchingRepositoryError('INVALID_TRANSACTION', 'Invalid database transaction.', {
      awsErrorName: name,
    });
  }

  throw new MatchingRepositoryError('INFRASTRUCTURE', 'Database write failed.', {
    awsErrorName: name,
  });
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sortedUnique(values: Iterable<string>): string[] {
  return Array.from(new Set(values)).sort(compareStrings);
}

function buildExclusionChecks(
  pk: string,
  tableName: string,
  activeMemberIds: readonly UserId[],
  expectedExclusions: Exclusions
): TransactItem[] {
  const checks: TransactItem[] = [];
  for (const giverId of sortedUnique(activeMemberIds)) {
    const targets = expectedExclusions.get(giverId);
    const targetList = targets ? sortedUnique(targets) : [];

    if (targetList.length === 0) {
      checks.push({
        ConditionCheck: {
          TableName: tableName,
          Key: { PK: pk, SK: exclusionsSortKey(giverId) },
          ConditionExpression: 'attribute_not_exists(PK) OR size(excludedUserIds) = :zero',
          ExpressionAttributeValues: { ':zero': 0 },
        },
      });
    } else {
      checks.push({
        ConditionCheck: {
          TableName: tableName,
          Key: { PK: pk, SK: exclusionsSortKey(giverId) },
          ConditionExpression: 'excludedUserIds = :expectedExcluded',
          ExpressionAttributeValues: { ':expectedExcluded': targetList },
        },
      });
    }
  }
  return checks;
}

export interface DynamoDBMatchingRepositoryOptions {
  readonly tableName: string;
  readonly client?: DynamoDBDocumentClient;
  readonly region?: string;
}

/**
 * Production AWS DynamoDB implementation of MatchingRepository against the
 * shared `MemoryExchangeTable` (PK = ROOM#<roomId>).
 *
 * Uses AWS SDK v3 default credential provider chain when no custom client is injected.
 * Never falls back to InMemoryMatchingRepository on missing configuration.
 */
export class DynamoDBMatchingRepository implements MatchingRepository {
  private readonly tableName: string;
  private readonly client: DynamoDBDocumentClient;

  constructor(options: DynamoDBMatchingRepositoryOptions) {
    if (typeof options.tableName !== 'string' || options.tableName.trim().length === 0) {
      throw new MatchingRepositoryError(
        'CONFIGURATION',
        'TABLE_NAME must be configured for DynamoDBMatchingRepository.'
      );
    }
    this.tableName = options.tableName.trim();
    this.client = options.client ?? getDefaultDocClient(options.region);
  }

  async getRoom(roomId: string): Promise<MatchingRoom | null> {
    if (typeof roomId !== 'string' || roomId.trim().length === 0) {
      return null;
    }

    try {
      const res = await this.client.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { PK: roomPartitionKey(roomId), SK: ROOM_META_SK },
          ConsistentRead: true,
        })
      );
      if (!res.Item || !isPlainRecord(res.Item)) return null;
      const mapped = mapDynamoRoom(res.Item);
      if (!mapped) {
        throw new MatchingRepositoryError('INVALID_DATA', 'Stored room metadata is malformed.');
      }
      return mapped;
    } catch (err) {
      throw classifyReadError(err);
    }
  }

  async getMember(roomId: string, userId: UserId): Promise<MatchingMember | null> {
    if (!roomId.trim() || !userId.trim()) return null;

    try {
      const res = await this.client.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { PK: roomPartitionKey(roomId), SK: memberSortKey(userId) },
          ConsistentRead: true,
        })
      );
      if (!res.Item || !isPlainRecord(res.Item)) return null;
      const mapped = mapDynamoMember(res.Item);
      if (!mapped) {
        throw new MatchingRepositoryError('INVALID_DATA', 'Stored member record is malformed.');
      }
      return mapped;
    } catch (err) {
      throw classifyReadError(err);
    }
  }

  async getActiveAssignment(roomId: string, giverId: UserId): Promise<AssignmentRecord | null> {
    if (!roomId.trim() || !giverId.trim()) return null;

    try {
      const res = await this.client.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { PK: roomPartitionKey(roomId), SK: outgoingAssignmentSortKey(giverId) },
          ConsistentRead: true,
        })
      );
      if (!res.Item || !isPlainRecord(res.Item)) return null;
      return mapDynamoAssignment(res.Item);
    } catch (err) {
      throw classifyReadError(err);
    }
  }

  async getIncomingAssignment(
    roomId: string,
    recipientId: UserId
  ): Promise<AssignmentRecord | null> {
    if (!roomId.trim() || !recipientId.trim()) return null;

    try {
      const res = await this.client.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { PK: roomPartitionKey(roomId), SK: incomingAssignmentSortKey(recipientId) },
          ConsistentRead: true,
        })
      );
      if (!res.Item || !isPlainRecord(res.Item)) return null;
      return mapDynamoAssignment(res.Item);
    } catch (err) {
      throw classifyReadError(err);
    }
  }

  async getMatchingSnapshot(roomId: string): Promise<MatchingSnapshot | null> {
    if (!roomId.trim()) return null;

    const pk = roomPartitionKey(roomId);
    const items: Record<string, unknown>[] = [];
    let exclusiveStartKey: Record<string, unknown> | undefined;

    try {
      do {
        const page = await this.client.send(
          new QueryCommand({
            TableName: this.tableName,
            KeyConditionExpression: 'PK = :pk',
            ExpressionAttributeValues: { ':pk': pk },
            ProjectionExpression: SNAPSHOT_PROJECTION,
            ExpressionAttributeNames: SNAPSHOT_ATTR_NAMES,
            ConsistentRead: true,
            ExclusiveStartKey: exclusiveStartKey,
          })
        );

        for (const raw of page.Items ?? []) {
          if (isPlainRecord(raw)) {
            items.push(raw);
          }
        }
        exclusiveStartKey = page.LastEvaluatedKey;
      } while (exclusiveStartKey !== undefined);
    } catch (err) {
      throw classifyReadError(err);
    }

    let room: MatchingRoom | null = null;
    const members: MatchingMember[] = [];
    const exclusions = new Map<UserId, ReadonlySet<UserId>>();
    const assignments: AssignmentRecord[] = [];
    const cardsByAssignmentId = new Map<string, CardSnapshot>();

    for (const item of items) {
      const sk = item.SK;
      if (typeof sk !== 'string') continue;

      if (sk === ROOM_META_SK) {
        room = mapDynamoRoom(item);
        if (!room) {
          throw new MatchingRepositoryError('INVALID_DATA', 'Stored room metadata is malformed.');
        }
        continue;
      }

      if (sk.startsWith('MEMBER#')) {
        const member = mapDynamoMember(item);
        if (!member) {
          throw new MatchingRepositoryError('INVALID_DATA', 'Stored member record is malformed.');
        }
        members.push(member);
        continue;
      }

      if (sk.startsWith('EXCL#')) {
        const parsed = mapDynamoExclusions(item);
        if (!parsed) {
          throw new MatchingRepositoryError(
            'INVALID_DATA',
            'Stored exclusion record is malformed.'
          );
        }
        if (parsed.excludedUserIds.length > 0) {
          exclusions.set(parsed.giverId, new Set(parsed.excludedUserIds));
        }
        continue;
      }

      if (sk.startsWith('ASSIGN#GIVER#')) {
        const assignment = mapDynamoAssignment(item);
        if (assignment) {
          assignments.push(assignment);
        }
        continue;
      }

      if (sk.startsWith('CARD#')) {
        const card = mapDynamoCardSnapshot(item);
        if (!card) {
          throw new MatchingRepositoryError('INVALID_DATA', 'Stored card metadata is malformed.');
        }
        cardsByAssignmentId.set(card.assignmentId, card);
      }
    }

    if (!room) {
      return null;
    }

    return {
      room,
      members,
      exclusions,
      assignments,
      cardsByAssignmentId,
    };
  }

  async saveExclusionsConditional(
    command: SaveExclusionsCommand
  ): Promise<RepositoryCommitResult> {
    const pk = roomPartitionKey(command.roomId);
    const normalizedTargets = sortedUnique(
      command.excludedUserIds.filter((id) => id !== command.giverId)
    );

    // Conditional Update on META avoids combining ConditionCheck + Update on the same key.
    const transactItems: TransactItem[] = [
      {
        Update: {
          TableName: this.tableName,
          Key: { PK: pk, SK: ROOM_META_SK },
          UpdateExpression: 'SET #version = :nextVersion, updatedAt = :updatedAt',
          ConditionExpression: '#phase = :expectedPhase AND #version = :expectedVersion',
          ExpressionAttributeNames: {
            '#phase': 'phase',
            '#version': 'version',
          },
          ExpressionAttributeValues: {
            ':expectedPhase': command.expectedRoomPhase,
            ':expectedVersion': command.expectedRoomVersion,
            ':nextVersion': command.nextRoomVersion,
            ':updatedAt': command.updatedAt,
          },
        },
      },
      {
        ConditionCheck: {
          TableName: this.tableName,
          Key: { PK: pk, SK: memberSortKey(command.giverId) },
          ConditionExpression: '#status = :active',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':active': 'ACTIVE' },
        },
      },
    ];

    for (const targetId of normalizedTargets) {
      transactItems.push({
        ConditionCheck: {
          TableName: this.tableName,
          Key: { PK: pk, SK: memberSortKey(targetId) },
          ConditionExpression: '#status = :active',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':active': 'ACTIVE' },
        },
      });
    }

    if (normalizedTargets.length === 0) {
      transactItems.push({
        Delete: {
          TableName: this.tableName,
          Key: { PK: pk, SK: exclusionsSortKey(command.giverId) },
        },
      });
    } else {
      transactItems.push({
        Put: {
          TableName: this.tableName,
          Item: {
            PK: pk,
            SK: exclusionsSortKey(command.giverId),
            roomId: command.roomId,
            giverId: command.giverId,
            excludedUserIds: normalizedTargets,
            updatedAt: command.updatedAt,
          },
        },
      });
    }

    assertValidTransactionItems(transactItems);

    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: transactItems }));
      return { ok: true, roomVersion: command.nextRoomVersion };
    } catch (err) {
      return handleTransactionError(err, 'Room state changed concurrently. Please retry.');
    }
  }

  async commitDraw(command: CommitDrawCommand): Promise<RepositoryCommitResult> {
    const pk = roomPartitionKey(command.roomId);
    const expectedMemberCount =
      command.expectedMemberCount ?? command.expectedActiveMemberIds.length;

    const transactItems: TransactItem[] = [
      {
        Update: {
          TableName: this.tableName,
          Key: { PK: pk, SK: ROOM_META_SK },
          UpdateExpression: 'SET #phase = :drawn, #version = :nextVersion, drawnAt = :drawnAt',
          ConditionExpression:
            '#phase = :expectedPhase AND #version = :expectedVersion AND memberCount = :expectedMemberCount',
          ExpressionAttributeNames: {
            '#phase': 'phase',
            '#version': 'version',
          },
          ExpressionAttributeValues: {
            ':expectedPhase': command.expectedRoomPhase,
            ':expectedVersion': command.expectedRoomVersion,
            ':expectedMemberCount': expectedMemberCount,
            ':drawn': 'DRAWN',
            ':nextVersion': command.nextRoomVersion,
            ':drawnAt': command.drawnAt,
          },
        },
      },
    ];

    for (const memberId of sortedUnique(command.expectedActiveMemberIds)) {
      transactItems.push({
        ConditionCheck: {
          TableName: this.tableName,
          Key: { PK: pk, SK: memberSortKey(memberId) },
          ConditionExpression: '#status = :active',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':active': 'ACTIVE' },
        },
      });
    }

    transactItems.push(
      ...buildExclusionChecks(
        pk,
        this.tableName,
        command.expectedActiveMemberIds,
        command.expectedExclusions
      )
    );

    for (const record of command.assignments) {
      transactItems.push({
        Put: {
          TableName: this.tableName,
          Item: buildOutgoingAssignmentItem(record),
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      });
      transactItems.push({
        Put: {
          TableName: this.tableName,
          Item: buildIncomingAssignmentItem(record),
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      });
    }

    assertValidTransactionItems(transactItems);

    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: transactItems }));
      return { ok: true, roomVersion: command.nextRoomVersion };
    } catch (err) {
      return handleTransactionError(
        err,
        'Room state, membership, or exclusions changed before draw could commit.'
      );
    }
  }

  async commitRepair(command: CommitRepairCommand): Promise<RepositoryCommitResult> {
    const pk = roomPartitionKey(command.roomId);
    const expectedMemberCount =
      command.expectedMemberCount ?? command.expectedActiveMemberIds.length;

    const priorByGiver = new Map<UserId, { assignmentId: string; recipientId: UserId }>();
    const priorByRecipient = new Map<UserId, { assignmentId: string; giverId: UserId }>();
    for (const existing of command.expectedExistingAssignments ?? []) {
      priorByGiver.set(existing.giverId, {
        assignmentId: existing.assignmentId,
        recipientId: existing.recipientId,
      });
      priorByRecipient.set(existing.recipientId, {
        assignmentId: existing.assignmentId,
        giverId: existing.giverId,
      });
    }

    // 1. META update: bump version, decrement Person 1's active memberCount, keep phase = DRAWN.
    const transactItems: TransactItem[] = [
      {
        Update: {
          TableName: this.tableName,
          Key: { PK: pk, SK: ROOM_META_SK },
          UpdateExpression:
            'SET #version = :nextVersion, memberCount = memberCount - :one, repairedAt = :repairedAt',
          ConditionExpression:
            '#phase = :expectedPhase AND #version = :expectedVersion AND memberCount = :expectedMemberCount',
          ExpressionAttributeNames: {
            '#phase': 'phase',
            '#version': 'version',
          },
          ExpressionAttributeValues: {
            ':expectedPhase': command.expectedRoomPhase,
            ':expectedVersion': command.expectedRoomVersion,
            ':expectedMemberCount': expectedMemberCount,
            ':nextVersion': command.nextRoomVersion,
            ':one': 1,
            ':repairedAt': command.repairedAt,
          },
        },
      },
      // 2. Partial Update on dropped member preserves displayName, wishlist array, and other fields.
      {
        Update: {
          TableName: this.tableName,
          Key: { PK: pk, SK: memberSortKey(command.droppedUserId) },
          UpdateExpression: 'SET #status = :dropped',
          ConditionExpression: '#status = :active',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':active': 'ACTIVE',
            ':dropped': 'DROPPED',
          },
        },
      },
    ];

    // 3. Verify all surviving members remain ACTIVE (excluding droppedUserId which already has an Update).
    for (const memberId of sortedUnique(command.expectedActiveMemberIds)) {
      if (memberId === command.droppedUserId) continue;
      transactItems.push({
        ConditionCheck: {
          TableName: this.tableName,
          Key: { PK: pk, SK: memberSortKey(memberId) },
          ConditionExpression: '#status = :active',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':active': 'ACTIVE' },
        },
      });
    }

    // 4. Verify exclusions have not changed since snapshot.
    transactItems.push(
      ...buildExclusionChecks(
        pk,
        this.tableName,
        command.expectedActiveMemberIds,
        command.expectedExclusions
      )
    );

    // 5. ConditionCheck every expected card state (absent, DRAFT, or SEALED + version).
    //    Never writes or deletes Person 3's CARD# items.
    for (const cardState of command.expectedCardStates) {
      if (!cardState.exists) {
        transactItems.push({
          ConditionCheck: {
            TableName: this.tableName,
            Key: { PK: pk, SK: cardSortKey(cardState.assignmentId) },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        });
      } else {
        transactItems.push({
          ConditionCheck: {
            TableName: this.tableName,
            Key: { PK: pk, SK: cardSortKey(cardState.assignmentId) },
            ConditionExpression: '#status = :cardStatus AND #version = :cardVersion',
            ExpressionAttributeNames: {
              '#status': 'status',
              '#version': 'version',
            },
            ExpressionAttributeValues: {
              ':cardStatus': cardState.status,
              ':cardVersion': cardState.version,
            },
          },
        });
      }
    }

    // 6. Build desired final outgoing & incoming indexes before generating actions so no key
    //    receives both a Delete and a Put.
    const upsertedByGiver = new Map<UserId, AssignmentRecord>();
    const upsertedByRecipient = new Map<UserId, AssignmentRecord>();
    for (const record of command.upsertedAssignments) {
      upsertedByGiver.set(record.giverId, record);
      upsertedByRecipient.set(record.recipientId, record);
    }

    for (const removedGiverId of sortedUnique(command.removedOutgoingGiverIds)) {
      if (upsertedByGiver.has(removedGiverId)) {
        throw new MatchingRepositoryError(
          'INVALID_TRANSACTION',
          'Repair plan has conflicting delete and put operations for an outgoing assignment.'
        );
      }
      const prior = priorByGiver.get(removedGiverId);
      transactItems.push({
        Delete: {
          TableName: this.tableName,
          Key: { PK: pk, SK: outgoingAssignmentSortKey(removedGiverId) },
          ConditionExpression: prior
            ? 'assignmentId = :expectedId AND #status = :active'
            : 'attribute_exists(PK)',
          ...(prior
            ? {
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':expectedId': prior.assignmentId,
                  ':active': 'ACTIVE',
                },
              }
            : {}),
        },
      });
    }

    for (const removedRecipientId of sortedUnique(command.removedIncomingRecipientIds)) {
      if (upsertedByRecipient.has(removedRecipientId)) {
        throw new MatchingRepositoryError(
          'INVALID_TRANSACTION',
          'Repair plan has conflicting delete and put operations for an incoming assignment.'
        );
      }
      const prior = priorByRecipient.get(removedRecipientId);
      transactItems.push({
        Delete: {
          TableName: this.tableName,
          Key: { PK: pk, SK: incomingAssignmentSortKey(removedRecipientId) },
          ConditionExpression: prior
            ? 'assignmentId = :expectedId AND #status = :active'
            : 'attribute_exists(PK)',
          ...(prior
            ? {
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':expectedId': prior.assignmentId,
                  ':active': 'ACTIVE',
                },
              }
            : {}),
        },
      });
    }

    for (const record of command.upsertedAssignments) {
      const priorOut = priorByGiver.get(record.giverId);
      const outUnchanged =
        priorOut !== undefined &&
        priorOut.assignmentId === record.assignmentId &&
        priorOut.recipientId === record.recipientId;

      if (outUnchanged) {
        // Preserve unchanged outgoing assignment record and verify it did not mutate concurrently.
        transactItems.push({
          ConditionCheck: {
            TableName: this.tableName,
            Key: { PK: pk, SK: outgoingAssignmentSortKey(record.giverId) },
            ConditionExpression:
              'assignmentId = :expectedId AND recipientId = :expectedRecipient AND #status = :active',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':expectedId': priorOut.assignmentId,
              ':expectedRecipient': priorOut.recipientId,
              ':active': 'ACTIVE',
            },
          },
        });
      } else {
        transactItems.push({
          Put: {
            TableName: this.tableName,
            Item: buildOutgoingAssignmentItem(record),
            ConditionExpression: priorOut
              ? 'assignmentId = :expectedId AND #status = :active'
              : 'attribute_exists(PK)',
            ...(priorOut
              ? {
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':expectedId': priorOut.assignmentId,
                    ':active': 'ACTIVE',
                  },
                }
              : {}),
          },
        });
      }

      const priorIn = priorByRecipient.get(record.recipientId);
      const inUnchanged =
        priorIn !== undefined &&
        priorIn.assignmentId === record.assignmentId &&
        priorIn.giverId === record.giverId;

      if (inUnchanged) {
        transactItems.push({
          ConditionCheck: {
            TableName: this.tableName,
            Key: { PK: pk, SK: incomingAssignmentSortKey(record.recipientId) },
            ConditionExpression:
              'assignmentId = :expectedId AND giverId = :expectedGiver AND #status = :active',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':expectedId': priorIn.assignmentId,
              ':expectedGiver': priorIn.giverId,
              ':active': 'ACTIVE',
            },
          },
        });
      } else {
        transactItems.push({
          Put: {
            TableName: this.tableName,
            Item: buildIncomingAssignmentItem(record),
            ConditionExpression: priorIn
              ? 'assignmentId = :expectedId AND #status = :active'
              : 'attribute_exists(PK)',
            ...(priorIn
              ? {
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':expectedId': priorIn.assignmentId,
                    ':active': 'ACTIVE',
                  },
                }
              : {}),
          },
        });
      }
    }

    assertValidTransactionItems(transactItems);

    try {
      await this.client.send(new TransactWriteCommand({ TransactItems: transactItems }));
      return { ok: true, roomVersion: command.nextRoomVersion };
    } catch (err) {
      return handleTransactionError(
        err,
        'Room state, membership, assignments, or card state changed before repair could commit.'
      );
    }
  }
}

/**
 * Production factory requiring explicit `TABLE_NAME` environment configuration.
 * Never falls back to InMemoryMatchingRepository or a hardcoded table name.
 */
export function createDynamoMatchingRepositoryFromEnv(options?: {
  client?: DynamoDBDocumentClient;
  region?: string;
}): DynamoDBMatchingRepository {
  const tableName = process.env.TABLE_NAME;
  if (typeof tableName !== 'string' || tableName.trim().length === 0) {
    throw new MatchingRepositoryError(
      'CONFIGURATION',
      'TABLE_NAME environment variable must be configured.'
    );
  }
  return new DynamoDBMatchingRepository({
    tableName: tableName.trim(),
    client: options?.client,
    region: options?.region,
  });
}
