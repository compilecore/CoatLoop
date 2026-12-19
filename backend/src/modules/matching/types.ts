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
