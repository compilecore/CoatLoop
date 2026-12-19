/**
 * Stable participant identifier (e.g., Cognito user sub or internal user ID).
 * Never use mutable display names as matching identifiers.
 */
export type UserId = string;

export type MemberStatus = 'ACTIVE' | 'DROPPED';

/**
 * Minimal member record needed by the pure matching engine.
 * Personal fields such as displayName and wishlists are intentionally excluded
 * from matching decisions.
 */
export interface Member {
  readonly userId: UserId;
  readonly displayName?: string;
  readonly status: MemberStatus;
}

/**
 * Directed exclusion map: giverId -> set of recipientIds that giver cannot draw.
 *
 * Directed semantics: if A excludes B, A cannot draw B,
 * but B may still draw A unless B explicitly excludes A.
 */
export type Exclusions = ReadonlyMap<UserId, ReadonlySet<UserId>>;

/**
 * Directed bipartite graph over active participants.
 * adjacency maps each active giverId to the list of valid active recipientIds.
 */
export interface MatchingGraph {
  readonly activeMemberIds: readonly UserId[];
  readonly adjacency: ReadonlyMap<UserId, readonly UserId[]>;
}

/**
 * Pure matching output edge (no persistence IDs, names, or wishlists).
 * A separate service layer attaches assignmentId and metadata when persisting.
 */
export interface AssignmentPair {
  readonly giverId: UserId;
  readonly recipientId: UserId;
}

export type DrawErrorCode =
  | 'INSUFFICIENT_MEMBERS'
  | 'DUPLICATE_MEMBER_ID'
  | 'INVALID_MEMBER_ID'
  | 'INVALID_EXCLUSION'
  | 'NO_VALID_MATCHING';

export interface DrawError {
  readonly success: false;
  readonly code: DrawErrorCode;
  readonly message: string;
}

export type BuildGraphResult =
  | {
      readonly success: true;
      readonly graph: MatchingGraph;
    }
  | DrawError;

/**
 * Discriminated union returned by createDraw().
 * Failure variants intentionally carry no partial assignments.
 */
export type DrawResult =
  | {
      readonly success: true;
      readonly assignments: readonly AssignmentPair[];
    }
  | DrawError;

export type ValidationErrorCode =
  | 'INVALID_INPUT'
  | 'COUNT_MISMATCH'
  | 'UNKNOWN_GIVER'
  | 'UNKNOWN_RECIPIENT'
  | 'DROPPED_GIVER'
  | 'DROPPED_RECIPIENT'
  | 'DUPLICATE_GIVER'
  | 'DUPLICATE_RECIPIENT'
  | 'MISSING_GIVER'
  | 'SELF_ASSIGNMENT'
  | 'EXCLUDED_ASSIGNMENT';

export interface ValidationIssue {
  readonly code: ValidationErrorCode;
  readonly message: string;
}

export type ValidationResult =
  | {
      readonly valid: true;
    }
  | {
      readonly valid: false;
      readonly issues: readonly ValidationIssue[];
    };

/**
 * Returns a uniformly distributed integer in [0, maxExclusive).
 * Injectable so tests can run deterministically without mocking globals.
 */
export type RandomIntFn = (maxExclusive: number) => number;

export interface DrawOptions {
  readonly randomInt?: RandomIntFn;
}

// ---------------------------------------------------------------------------
// Phase 3 — Minimum-disruption dropout repair types
// ---------------------------------------------------------------------------

/**
 * Explicit upper bound on surviving participants for the O(n * 2^n) bitmask DP
 * dropout-repair solver. Does not limit the Phase 2 initial matching engine.
 */
export const MAX_REPAIR_PARTICIPANTS = 12;

export type RoomPhase = 'LOBBY' | 'DRAWN' | 'REVEALED';

/**
 * Card lifecycle state relevant to repair.
 * NONE indicates no card record exists yet; DRAFT and SEALED mirror Person 3's
 * CardRecord status without importing or coupling to the composer module.
 */
export type CardStatus = 'NONE' | 'DRAFT' | 'SEALED';

export interface ExistingAssignment {
  readonly assignmentId: string;
  readonly giverId: UserId;
  readonly recipientId: UserId;
  readonly cardStatus: CardStatus;
}

export interface RepairedAssignment {
  readonly assignmentId: string;
  readonly giverId: UserId;
  readonly recipientId: UserId;
  readonly cardStatus: CardStatus;
}

export interface RepairInput {
  readonly members: readonly Member[];
  readonly exclusions: Exclusions;
  readonly assignments: readonly ExistingAssignment[];
  readonly droppedUserId: UserId;
  readonly roomPhase: RoomPhase;
}

export interface RepairOptions {
  readonly generateAssignmentId?: () => string;
}

export type RepairErrorCode =
  | 'INVALID_ROOM_PHASE'
  | 'DROPPED_MEMBER_NOT_FOUND'
  | 'MEMBER_ALREADY_DROPPED'
  | 'INSUFFICIENT_MEMBERS'
  | 'INVALID_EXISTING_ASSIGNMENTS'
  | 'INVALID_EXCLUSION'
  | 'ROOM_SIZE_EXCEEDED'
  | 'SEALED_CONSENT_REQUIRED'
  | 'NO_VALID_REPAIR'
  | 'ASSIGNMENT_ID_COLLISION';

export interface RepairError {
  readonly success: false;
  readonly code: RepairErrorCode;
  readonly message: string;
}

export interface RepairSuccess {
  readonly success: true;
  readonly assignments: readonly RepairedAssignment[];
  readonly preservedCount: number;
  readonly changedCount: number;
  readonly minimumCost: number;
  readonly removedAssignmentIds: readonly string[];
  readonly supersededAssignmentIds: readonly string[];
  readonly newAssignmentIds: readonly string[];
}

export type RepairResult = RepairSuccess | RepairError;

/**
 * Aggregate-only summary safe to expose to a host or frontend response
 * without revealing any individual Secret Santa pairings.
 */
export interface RepairSummary {
  readonly preservedCount: number;
  readonly changedCount: number;
  readonly requiresConsent: boolean;
}

export interface CostMatrixResult {
  readonly participantIds: readonly UserId[];
  readonly matrix: readonly (readonly number[])[];
}

export type MinCostMatchingResult =
  | {
      readonly feasible: true;
      readonly minCost: number;
      readonly assignment: readonly number[];
    }
  | {
      readonly feasible: false;
      readonly reason: 'ROOM_SIZE_EXCEEDED' | 'INFEASIBLE' | 'INVALID_MATRIX';
    };
