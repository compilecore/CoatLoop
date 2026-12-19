export type RoomPhase = 'LOBBY' | 'DRAWN' | 'REVEALED';

export type MemberStatus = 'ACTIVE' | 'DROPPED';

export interface MatchingMember {
  readonly userId: string;
  readonly displayName: string;
  readonly status: MemberStatus;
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
  readonly recipientWishlist: string | null;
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
  | 'lobby'
  | 'drawn'
  | 'reassigned'
  | 'host-repair'
  | 'revealed';
