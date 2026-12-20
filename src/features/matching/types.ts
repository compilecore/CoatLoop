export type RoomPhase = 'LOBBY' | 'DRAWN' | 'REVEALED';

export type MemberStatus = 'ACTIVE' | 'DROPPED';

export interface MatchingMember {
  readonly userId: string;
  readonly displayName: string;
  readonly status: MemberStatus;
  /** Optional readiness flag returned by updated GET /rooms/{id}/status endpoints. */
  readonly wishlistReady?: boolean;
}

export interface MatchingCurrentMember extends MatchingMember {
  readonly wishlist?: readonly string[];
}

export interface MatchingRoomInfo {
  readonly roomId: string;
  readonly roomName: string;
  readonly hostId: string;
  readonly phase: RoomPhase;
  readonly budget?: number;
  readonly revealAt?: string;
  readonly version: number;
}

/**
 * Single-recipient assignment view exposed to the authenticated participant.
 * Structurally compatible with Person 3's ActiveAssignment contract without
 * importing backend or composer modules.
 */
export interface RecipientAssignment {
  readonly assignmentId: string;
  readonly giverId: string;
  readonly recipientId: string;
  readonly recipientName: string;
  readonly recipientWishlist: string | readonly string[] | null;
  readonly reassigned?: boolean;
}

/**
 * Aggregate-only mock outcome for the host dropout-repair preview panel.
 * Deliberately contains no individual giver-recipient relationships.
 */
export type RepairOutcome =
  | {
      readonly kind: 'success';
      readonly preservedCount: number;
      readonly changedCount: number;
    }
  | {
      readonly kind: 'consent_required';
      readonly preservedCount: number;
      readonly changedCount: number;
      readonly affectedSealedCount: number;
    }
  | {
      readonly kind: 'impossible';
      readonly reason: string;
    };

export type MatchingPreviewMode =
  | 'lobby-waiting'
  | 'lobby-ready'
  | 'drawn'
  | 'digital-only'
  | 'reassigned'
  | 'host-repair'
  | 'revealed';
