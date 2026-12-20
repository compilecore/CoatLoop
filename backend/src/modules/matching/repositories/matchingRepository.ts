import type {
  CardStatus,
  Exclusions,
  MemberStatus,
  RoomPhase,
  UserId,
} from '../types';

// ---------------------------------------------------------------------------
// Provisional shared domain contracts
// ---------------------------------------------------------------------------
// Person 1's rooms module is still in progress. These minimal interfaces are
// owned by matching until shared room contracts are finalized and confirmed.

export interface MatchingRoom {
  readonly roomId: string;
  readonly hostId: UserId;
  readonly phase: RoomPhase;
  readonly version: number;
  readonly revealAt: string;
}

export interface MatchingMember {
  readonly userId: UserId;
  readonly displayName: string;
  readonly wishlist: string | null;
  /**
   * Original stored `wishlist: string[]` from Person 1's MEMBER# item when present.
   * Preserved so DynamoDB ConditionCheck compares List vs List accurately.
   */
  readonly rawWishlist?: readonly string[];
  readonly status: MemberStatus;
}

export interface AssignmentRecord {
  readonly assignmentId: string;
  readonly roomId: string;
  readonly giverId: UserId;
  readonly recipientId: UserId;
  readonly reassigned: boolean;
  /** Optional denormalized recipient display name for Person 3's composer lookup. */
  readonly recipientName?: string;
  /** Optional denormalized normalized wishlist string for Person 3's composer lookup. */
  readonly recipientWishlist?: string | null;
}

/**
 * Minimal card metadata needed by matching and dropout repair.
 * Letter text, photo/audio keys, and URLs are intentionally excluded.
 * Absence of a CardSnapshot maps to matching domain CardStatus 'NONE'.
 */
export interface CardSnapshot {
  readonly assignmentId: string;
  readonly status: 'DRAFT' | 'SEALED';
  readonly version: number;
}

/**
 * Enriched server-side assignment view structurally compatible with
 * Person 3's ActiveAssignment interface (backend/src/modules/composer/types.ts).
 */
export interface ActiveAssignmentView {
  readonly assignmentId: string;
  readonly giverId: UserId;
  readonly recipientId: UserId;
  readonly recipientName: string;
  readonly recipientWishlist: string | null;
}

/**
 * Complete authoritative room snapshot read before running draw or repair.
 */
export interface MatchingSnapshot {
  readonly room: MatchingRoom;
  readonly members: readonly MatchingMember[];
  readonly exclusions: Exclusions;
  readonly assignments: readonly AssignmentRecord[];
  /** Card metadata indexed by assignmentId. Absent entries mean CardStatus 'NONE'. */
  readonly cardsByAssignmentId: ReadonlyMap<string, CardSnapshot>;
}

/**
 * Expected card state verified atomically during repair commit.
 * If `exists` is false, the future DynamoDB transaction must assert
 * `attribute_not_exists(PK)` on SK = CARD#<assignmentId>.
 */
export type ExpectedCardState =
  | {
      readonly assignmentId: string;
      readonly exists: false;
    }
  | {
      readonly assignmentId: string;
      readonly exists: true;
      readonly status: 'DRAFT' | 'SEALED';
      readonly version: number;
    };

export interface SaveExclusionsCommand {
  readonly roomId: string;
  readonly giverId: UserId;
  readonly excludedUserIds: readonly UserId[];
  readonly expectedRoomPhase: 'LOBBY';
  readonly expectedRoomVersion: number;
  readonly nextRoomVersion: number;
  readonly updatedAt: string;
}

export interface ExpectedMemberState {
  readonly userId: UserId;
  readonly wishlist: string | null;
  readonly rawWishlist?: readonly string[];
}

/**
 * Atomic initial draw commit command.
 *
 * Future DynamoDB transaction requirements (PK = ROOM#<roomId>):
 * - Conditionally update SK = META: phase = LOBBY AND version = expectedRoomVersion.
 * - Conditionally verify each active MEMBER#<userId> still has status = ACTIVE and the
 *   expected stored wishlist snapshot (protecting against wishlist edits that do not bump META.version).
 * - Write all SK = ASSIGN#GIVER#<giverId> and SK = ASSIGN#RECIPIENT#<recipientId> items.
 * - Advance phase to DRAWN and version to nextRoomVersion in the same transaction.
 */
export interface CommitDrawCommand {
  readonly roomId: string;
  readonly expectedRoomPhase: 'LOBBY';
  readonly expectedRoomVersion: number;
  readonly nextRoomVersion: number;
  readonly expectedMemberCount?: number;
  readonly expectedActiveMemberIds: readonly UserId[];
  readonly expectedMembers?: readonly ExpectedMemberState[];
  readonly expectedExclusions?: Exclusions;
  readonly assignments: readonly AssignmentRecord[];
  readonly drawnAt: string;
}

export interface ExpectedExistingAssignment {
  readonly assignmentId: string;
  readonly giverId: UserId;
  readonly recipientId: UserId;
}

/**
 * Atomic dropout repair commit command.
 *
 * Future DynamoDB transaction requirements (PK = ROOM#<roomId>):
 * - Conditionally update SK = META: phase = DRAWN AND version = expectedRoomVersion.
 * - Conditionally mark SK = MEMBER#<droppedUserId> as DROPPED (must currently be ACTIVE).
 * - Verify expected active member list and exclusion snapshot have not changed.
 * - Verify every existing assignmentId still matches the snapshot.
 * - ConditionCheck every entry in `expectedCardStates` (existence, status, and version)
 *   so concurrent draft creation or card sealing causes a 409 conflict.
 * - Delete obsolete outgoing and incoming keys (never issuing both Delete and Put on
 *   the same logical key inside one transaction).
 * - Put only final active outgoing and incoming assignment records.
 * - Never modify, delete, or transfer SK = CARD#<assignmentId> items.
 */
export interface CommitRepairCommand {
  readonly roomId: string;
  readonly droppedUserId: UserId;
  readonly expectedRoomPhase: 'DRAWN';
  readonly expectedRoomVersion: number;
  readonly nextRoomVersion: number;
  readonly expectedMemberCount?: number;
  readonly expectedActiveMemberIds: readonly UserId[];
  readonly expectedExclusions?: Exclusions;
  readonly expectedAssignmentIds: readonly string[];
  readonly expectedExistingAssignments?: readonly ExpectedExistingAssignment[];
  readonly expectedCardStates: readonly ExpectedCardState[];
  readonly removedOutgoingGiverIds: readonly UserId[];
  readonly removedIncomingRecipientIds: readonly UserId[];
  readonly upsertedAssignments: readonly AssignmentRecord[];
  readonly repairedAt: string;
}

export type RepositoryCommitResult =
  | {
      readonly ok: true;
      readonly roomVersion: number;
    }
  | {
      readonly ok: false;
      readonly reason: 'NOT_FOUND' | 'CONFLICT';
      readonly message: string;
    };

/**
 * Storage boundary for matching operations.
 * Completely independent of AWS SDK and DynamoDB types so InMemoryMatchingRepository
 * and a future DynamoDBMatchingRepository are interchangeable.
 */
export interface MatchingRepository {
  getRoom(roomId: string): Promise<MatchingRoom | null>;
  getMember(roomId: string, userId: UserId): Promise<MatchingMember | null>;
  getMatchingSnapshot(roomId: string): Promise<MatchingSnapshot | null>;
  getActiveAssignment(roomId: string, giverId: UserId): Promise<AssignmentRecord | null>;
  getIncomingAssignment(roomId: string, recipientId: UserId): Promise<AssignmentRecord | null>;
  saveExclusionsConditional(command: SaveExclusionsCommand): Promise<RepositoryCommitResult>;
  commitDraw(command: CommitDrawCommand): Promise<RepositoryCommitResult>;
  commitRepair(command: CommitRepairCommand): Promise<RepositoryCommitResult>;
}

/**
 * Helper mapping absent CardSnapshot records to matching domain 'NONE'.
 */
export function resolveCardStatus(snapshot: CardSnapshot | undefined): CardStatus {
  return snapshot ? snapshot.status : 'NONE';
}
