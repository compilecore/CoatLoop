import type { MatchingMember } from './types';

export interface ActiveMemberReadiness {
  readonly userId: string;
  readonly displayName: string;
  readonly isCurrentUser: boolean;
  readonly isHost: boolean;
  readonly wishlistReady?: boolean;
}

export interface WishlistReadinessSummary {
  readonly activeCount: number;
  readonly readyCount: number;
  readonly pendingCount: number;
  readonly hasAllReadiness: boolean;
  readonly allReady: boolean;
  readonly progressPercent: number;
  readonly members: readonly ActiveMemberReadiness[];
}

export type DrawEligibility =
  | {
      readonly allowed: true;
      readonly confirmationMessage: string;
    }
  | {
      readonly allowed: false;
      readonly reason: string;
    };

export type FormattedBudget =
  | {
      readonly kind: 'digital-only';
      readonly message: string;
    }
  | {
      readonly kind: 'physical';
      readonly amount: number;
      readonly formatted: string;
    }
  | {
      readonly kind: 'missing';
    };

export type FormattedWishlist =
  | { readonly kind: 'empty' }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'items'; readonly items: readonly string[] };

export interface MinimalAssignmentIdentity {
  readonly assignmentId: string;
  readonly recipientName: string;
  readonly recipientWishlist: string | readonly string[] | null;
  readonly reassigned: boolean;
}

export type KeepsakeOpenDecision<T extends MinimalAssignmentIdentity> =
  | { readonly action: 'open'; readonly assignmentId: string }
  | { readonly action: 'reassigned'; readonly assignment: T; readonly notice: string };

const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const REVEAL_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/**
 * Pure calculation of room-wide wishlist readiness across ACTIVE members only.
 * - Excludes DROPPED members.
 * - Deduplicates by userId so the host or any participant is never counted twice.
 * - Never treats `undefined` readiness flags as ready.
 * - Never mutates `members`.
 */
export function computeWishlistReadiness(
  members: readonly MatchingMember[],
  currentUserId: string,
  hostId?: string
): WishlistReadinessSummary {
  const seen = new Set<string>();
  const activeEntries: ActiveMemberReadiness[] = [];
  let readyCount = 0;
  let hasAllReadiness = true;

  for (const member of members) {
    if (member.status !== 'ACTIVE' || seen.has(member.userId)) {
      continue;
    }
    seen.add(member.userId);

    if (typeof member.wishlistReady !== 'boolean') {
      hasAllReadiness = false;
    } else if (member.wishlistReady) {
      readyCount += 1;
    }

    activeEntries.push({
      userId: member.userId,
      displayName: member.displayName,
      isCurrentUser: member.userId === currentUserId,
      isHost: hostId !== undefined && member.userId === hostId,
      wishlistReady: member.wishlistReady,
    });
  }

  const activeCount = activeEntries.length;
  if (activeCount === 0) {
    return {
      activeCount: 0,
      readyCount: 0,
      pendingCount: 0,
      hasAllReadiness: false,
      allReady: false,
      progressPercent: 0,
      members: [],
    };
  }

  const pendingCount = hasAllReadiness ? activeCount - readyCount : 0;
  const allReady = hasAllReadiness && pendingCount === 0 && activeCount >= 2;
  const progressPercent = hasAllReadiness ? Math.round((readyCount / activeCount) * 100) : 0;

  return {
    activeCount,
    readyCount: hasAllReadiness ? readyCount : 0,
    pendingCount,
    hasAllReadiness,
    allReady,
    progressPercent,
    members: activeEntries,
  };
}

/**
 * Determines whether the host can trigger Start Draw and explains why if disabled.
 * When readiness flags are missing/incomplete from an older room API, allows
 * the host to attempt the draw once >= 2 active members exist so the backend
 * enforces authoritative wishlist readiness.
 */
export function evaluateDrawEligibility(summary: WishlistReadinessSummary): DrawEligibility {
  if (summary.activeCount < 2) {
    return {
      allowed: false,
      reason: 'At least two friends are needed to start.',
    };
  }

  if (summary.hasAllReadiness && summary.pendingCount > 0) {
    return {
      allowed: false,
      reason:
        summary.pendingCount === 1
          ? 'Waiting for 1 participant to finish their wishlist.'
          : `Waiting for ${summary.pendingCount} participants to finish their wishlists.`,
    };
  }

  if (!summary.hasAllReadiness) {
    return {
      allowed: true,
      confirmationMessage:
        'Draw names and close sign-ups? Everyone must have a wishlist saved before the draw can start.',
    };
  }

  return {
    allowed: true,
    confirmationMessage: "Everyone's wishlist is ready. Draw names and close sign-ups?",
  };
}

/**
 * Checks whether the current user's own wishlist array has at least one non-empty item.
 */
export function isOwnWishlistReady(wishlist: readonly string[] | undefined): boolean {
  if (!Array.isArray(wishlist)) return false;
  return wishlist.some((item) => typeof item === 'string' && item.trim().length > 0);
}

/**
 * Formats Person 1's whole-rupee gift budget without dividing by 100.
 * Explicitly distinguishes 0 (digital-only exchange) from missing/invalid budgets.
 */
export function formatRoomBudget(budget: unknown): FormattedBudget {
  if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0) {
    return { kind: 'missing' };
  }

  if (budget === 0) {
    return {
      kind: 'digital-only',
      message: 'Digital-only exchange — your memory is the gift.',
    };
  }

  return {
    kind: 'physical',
    amount: budget,
    formatted: INR_FORMATTER.format(budget),
  };
}

/**
 * Formats an ISO reveal timestamp in the user's local timezone, or returns null
 * when missing or invalid.
 */
export function formatRevealDate(revealAt: unknown): string | null {
  if (typeof revealAt !== 'string' || revealAt.trim().length === 0) {
    return null;
  }
  const parsed = Date.parse(revealAt);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return REVEAL_DATE_FORMATTER.format(new Date(parsed));
}

/**
 * Preserves array item boundaries when the API returns `string[]`, and preserves
 * normalized string text verbatim without splitting on commas when boundaries are
 * unavailable.
 */
export function formatRecipientWishlist(
  raw: string | readonly string[] | null | undefined
): FormattedWishlist {
  if (Array.isArray(raw)) {
    const items = raw
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    return items.length > 0 ? { kind: 'items', items } : { kind: 'empty' };
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? { kind: 'text', text: trimmed } : { kind: 'empty' };
  }

  return { kind: 'empty' };
}

/**
 * Guards the composer handoff against stale assignment IDs after a dropout repair.
 * If the authoritative active assignment ID differs from what was displayed,
 * blocks opening the old recipient's composer and updates the UI with the new match.
 */
export function resolveKeepsakeOpen<T extends MinimalAssignmentIdentity>(
  displayedAssignmentId: string,
  latest: T
): KeepsakeOpenDecision<T> {
  if (latest.assignmentId !== displayedAssignmentId) {
    return {
      action: 'reassigned',
      assignment: {
        ...latest,
        reassigned: true,
      },
      notice: 'Your match changed. Review your new recipient before opening the editor.',
    };
  }

  return {
    action: 'open',
    assignmentId: latest.assignmentId,
  };
}
