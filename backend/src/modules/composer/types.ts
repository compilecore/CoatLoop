export type CardStatus = 'DRAFT' | 'SEALED';
export type MediaKind = 'photo' | 'audio';

/**
 * Matches DynamoDB item:
 *   PK = ROOM#<roomId>
 *   SK = CARD#<assignmentId>
 */
export interface CardRecord {
  assignmentId: string;
  roomId: string;
  giverId: string;
  recipientId: string;
  title: string;
  letter: string;
  promptUsed: string | null;
  photoKey: string | null;
  photoMime: string | null;
  pendingPhotoKey: string | null;
  audioKey: string | null;
  audioMime: string | null;
  status: CardStatus;
  version: number;
  updatedAt: string;
  sealedAt: string | null;
}

export interface ActiveAssignment {
  assignmentId: string;
  giverId: string;
  recipientId: string;
  recipientName: string;
  recipientWishlist: string | null;
}

export interface ObjectMetadata {
  contentLength: number;
  contentType: string;
}

export interface ComposerRepository {
  /** Resolves Person 2's SK = ASSIGN#GIVER#<giverId> */
  getActiveAssignment(roomId: string, giverId: string): Promise<ActiveAssignment | null>;
  /** Reads SK = CARD#<assignmentId> */
  getCard(roomId: string, assignmentId: string): Promise<CardRecord | null>;
  /**
   * Conditionally saves a draft card.
   * Must fail (return false) if the stored version !== expectedVersion or status === 'SEALED'.
   */
  putDraftConditional(card: CardRecord, expectedVersion: number): Promise<boolean>;
  /**
   * Conditionally seals a draft card.
   * Must fail (return false) if the stored version !== expectedVersion or status !== 'DRAFT'.
   */
  sealCardConditional(card: CardRecord, expectedVersion: number): Promise<boolean>;
}

export interface MediaStorage {
  createPresignedPutUrl(
    objectKey: string,
    contentType: string,
    expiresInSeconds: number
  ): Promise<string>;
  createPresignedGetUrl?(objectKey: string, expiresInSeconds: number): Promise<string>;
  /** Returns null if the object does not exist in S3. */
  headObject(objectKey: string): Promise<ObjectMetadata | null>;
}

export interface ComposerDeps {
  repo: ComposerRepository;
  storage: MediaStorage;
  now?: () => Date;
  uuid?: () => string;
}

export interface ApiResult<T = unknown> {
  statusCode: number;
  body: T;
}

export function cardPartitionKey(roomId: string): string {
  return `ROOM#${roomId}`;
}

export function cardSortKey(assignmentId: string): string {
  return `CARD#${assignmentId}`;
}
