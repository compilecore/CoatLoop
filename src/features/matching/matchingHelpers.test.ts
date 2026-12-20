import { describe, expect, it } from 'vitest';
import {
  computeWishlistReadiness,
  evaluateDrawEligibility,
  formatRecipientWishlist,
  formatRevealDate,
  formatRoomBudget,
  isOwnWishlistReady,
  resolveKeepsakeOpen,
} from './matchingHelpers';
import type { MatchingMember } from './types';

function active(userId: string, displayName: string, wishlistReady?: boolean): MatchingMember {
  return { userId, displayName, status: 'ACTIVE', wishlistReady };
}

function dropped(userId: string, displayName: string, wishlistReady?: boolean): MatchingMember {
  return { userId, displayName, status: 'DROPPED', wishlistReady };
}

describe('computeWishlistReadiness & evaluateDrawEligibility', () => {
  it('1. handles all active participants ready', () => {
    const members = [
      active('u1', 'Rahini', true),
      active('u2', 'Meera', true),
      active('u3', 'Arjun', true),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.activeCount).toBe(3);
    expect(summary.readyCount).toBe(3);
    expect(summary.pendingCount).toBe(0);
    expect(summary.hasAllReadiness).toBe(true);
    expect(summary.allReady).toBe(true);
    expect(summary.progressPercent).toBe(100);
    expect(evaluateDrawEligibility(summary)).toEqual({
      allowed: true,
      confirmationMessage: "Everyone's wishlist is ready. Draw names and close sign-ups?",
    });
  });

  it('2. handles some participants pending', () => {
    const members = [
      active('u1', 'Rahini', true),
      active('u2', 'Meera', true),
      active('u3', 'Arjun', true),
      active('u4', 'Tara', false),
      active('u5', 'Dev', false),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.activeCount).toBe(5);
    expect(summary.readyCount).toBe(3);
    expect(summary.pendingCount).toBe(2);
    expect(summary.hasAllReadiness).toBe(true);
    expect(summary.allReady).toBe(false);
    expect(summary.progressPercent).toBe(60);
    expect(evaluateDrawEligibility(summary)).toEqual({
      allowed: false,
      reason: 'Waiting for 2 participants to finish their wishlists.',
    });
  });

  it('3. counts host pending properly (host included once)', () => {
    const members = [
      active('u1', 'Rahini', false),
      active('u2', 'Meera', true),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.activeCount).toBe(2);
    expect(summary.readyCount).toBe(1);
    expect(summary.pendingCount).toBe(1);
    expect(summary.allReady).toBe(false);
    expect(evaluateDrawEligibility(summary)).toEqual({
      allowed: false,
      reason: 'Waiting for 1 participant to finish their wishlist.',
    });
  });

  it('4. ignores dropped members even if their readiness is false or true', () => {
    const members = [
      active('u1', 'Rahini', true),
      active('u2', 'Meera', true),
      dropped('u3', 'Dev', false),
      dropped('u4', 'Old', undefined),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.activeCount).toBe(2);
    expect(summary.readyCount).toBe(2);
    expect(summary.pendingCount).toBe(0);
    expect(summary.hasAllReadiness).toBe(true);
    expect(summary.allReady).toBe(true);
    expect(summary.members.map((m) => m.userId)).toEqual(['u1', 'u2']);
  });

  it('5. marks current user who is also the host without double-counting', () => {
    const members = [
      active('u1', 'Rahini', true),
      active('u1', 'Rahini', true),
      active('u2', 'Meera', true),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.activeCount).toBe(2);
    expect(summary.readyCount).toBe(2);
    expect(summary.members[0]).toEqual({
      userId: 'u1',
      displayName: 'Rahini',
      isCurrentUser: true,
      isHost: true,
      wishlistReady: true,
    });
  });

  it('6. handles empty participant list without division by zero', () => {
    const summary = computeWishlistReadiness([], 'u1', 'u1');

    expect(summary.activeCount).toBe(0);
    expect(summary.readyCount).toBe(0);
    expect(summary.pendingCount).toBe(0);
    expect(summary.progressPercent).toBe(0);
    expect(summary.allReady).toBe(false);
    expect(evaluateDrawEligibility(summary)).toEqual({
      allowed: false,
      reason: 'At least two friends are needed to start.',
    });
  });

  it('7. rejects draw when only one active participant exists', () => {
    const summary = computeWishlistReadiness([active('u1', 'Rahini', true)], 'u1', 'u1');

    expect(summary.activeCount).toBe(1);
    expect(summary.readyCount).toBe(1);
    expect(summary.allReady).toBe(false);
    expect(evaluateDrawEligibility(summary)).toEqual({
      allowed: false,
      reason: 'At least two friends are needed to start.',
    });
  });

  it('8. handles missing readiness flags cleanly without fabricating counts', () => {
    const members = [
      active('u1', 'Rahini', undefined),
      active('u2', 'Meera', undefined),
      active('u3', 'Arjun', undefined),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.hasAllReadiness).toBe(false);
    expect(summary.readyCount).toBe(0);
    expect(summary.pendingCount).toBe(0);
    expect(summary.allReady).toBe(false);
    // Allows host attempt so backend remains authoritative.
    expect(evaluateDrawEligibility(summary).allowed).toBe(true);
  });

  it('9. handles partial readiness information without treating undefined as ready', () => {
    const members = [
      active('u1', 'Rahini', true),
      active('u2', 'Meera', undefined),
    ];
    const summary = computeWishlistReadiness(members, 'u1', 'u1');

    expect(summary.hasAllReadiness).toBe(false);
    expect(summary.allReady).toBe(false);
    expect(summary.readyCount).toBe(0);
    expect(evaluateDrawEligibility(summary).allowed).toBe(true);
  });

  it('checks own wishlist array readiness accurately', () => {
    expect(isOwnWishlistReady(['Books'])).toBe(true);
    expect(isOwnWishlistReady(['', '  Tea  '])).toBe(true);
    expect(isOwnWishlistReady([])).toBe(false);
    expect(isOwnWishlistReady(['   '])).toBe(false);
    expect(isOwnWishlistReady(undefined)).toBe(false);
  });
});

describe('formatRoomBudget & formatRevealDate', () => {
  it('10. treats budget of 0 as digital-only exchange (not missing)', () => {
    expect(formatRoomBudget(0)).toEqual({
      kind: 'digital-only',
      message: 'Digital-only exchange — your memory is the gift.',
    });
  });

  it('11 & 12. formats whole-rupee Indian currency budgets without dividing by 100', () => {
    const b500 = formatRoomBudget(500);
    expect(b500).toEqual({
      kind: 'physical',
      amount: 500,
      formatted: '₹500',
    });

    const b1500 = formatRoomBudget(1500);
    expect(b1500).toEqual({
      kind: 'physical',
      amount: 1500,
      formatted: '₹1,500',
    });

    const b100000 = formatRoomBudget(100000);
    expect(b100000).toEqual({
      kind: 'physical',
      amount: 100000,
      formatted: '₹1,00,000',
    });
  });

  it('13. handles missing or invalid budgets safely', () => {
    expect(formatRoomBudget(undefined)).toEqual({ kind: 'missing' });
    expect(formatRoomBudget(null)).toEqual({ kind: 'missing' });
    expect(formatRoomBudget(-100)).toEqual({ kind: 'missing' });
    expect(formatRoomBudget(Number.NaN)).toEqual({ kind: 'missing' });
  });

  it('14. formats valid reveal ISO dates and rejects invalid reveal dates safely', () => {
    const valid = formatRevealDate('2026-12-25T18:00:00.000Z');
    expect(typeof valid).toBe('string');
    expect(valid!.length).toBeGreaterThan(0);

    expect(formatRevealDate(undefined)).toBeNull();
    expect(formatRevealDate(null)).toBeNull();
    expect(formatRevealDate('')).toBeNull();
    expect(formatRevealDate('not-a-date')).toBeNull();
  });
});

describe('formatRecipientWishlist & resolveKeepsakeOpen', () => {
  it('15. preserves normalized text without splitting commas and supports array wishlists', () => {
    expect(formatRecipientWishlist('Books, Dark chocolate, a letter with, commas')).toEqual({
      kind: 'text',
      text: 'Books, Dark chocolate, a letter with, commas',
    });
    expect(formatRecipientWishlist(['  Coffee  ', '', 'Postcards'])).toEqual({
      kind: 'items',
      items: ['Coffee', 'Postcards'],
    });
    expect(formatRecipientWishlist(null)).toEqual({ kind: 'empty' });
    expect(formatRecipientWishlist('   ')).toEqual({ kind: 'empty' });
    expect(formatRecipientWishlist([])).toEqual({ kind: 'empty' });
  });

  it('18. blocks opening old composer and surfaces reassignment when assignmentId changed', () => {
    const same = resolveKeepsakeOpen('assign-1', {
      assignmentId: 'assign-1',
      recipientName: 'Alex',
      recipientWishlist: 'Coffee',
      reassigned: false,
    });
    expect(same).toEqual({ action: 'open', assignmentId: 'assign-1' });

    const changed = resolveKeepsakeOpen('assign-1', {
      assignmentId: 'assign-2',
      recipientName: 'Maya',
      recipientWishlist: 'Books',
      reassigned: true,
    });
    expect(changed).toEqual({
      action: 'reassigned',
      assignment: {
        assignmentId: 'assign-2',
        recipientName: 'Maya',
        recipientWishlist: 'Books',
        reassigned: true,
      },
      notice: 'Your match changed. Review your new recipient before opening the editor.',
    });
  });
});
