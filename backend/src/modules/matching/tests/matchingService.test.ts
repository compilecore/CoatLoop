import { describe, expect, it, vi } from 'vitest';
import type { ActiveAssignment as ComposerActiveAssignment } from '../../composer/types';
import type { MatchingMember } from '../repositories/matchingRepository';
import { MatchingService } from '../services/matchingService';
import {
  FIXED_NOW,
  FOUR_MEMBERS,
  HOST_USER_ID,
  IDENTITY_RANDOM_INT,
  OTHER_ROOM_ID,
  ROOM_ID,
  SIX_MEMBERS,
  createIdCounter,
  createLobbyRoom,
  createMatchingHarness,
} from './fixtures';
import { InMemoryMatchingRepository } from '../repositories/inMemoryMatchingRepository';

// Compile-time verification that MatchingService.getActiveAssignment satisfies
// Person 3's ComposerRepository.getActiveAssignment return contract.
type ServiceLookupFn = (
  roomId: string,
  giverId: string
) => Promise<ComposerActiveAssignment | null>;

describe('MatchingService — authorization, unrestricted draw, wishlist readiness & repair', () => {
  it('enforces auth, membership, dropped-member, host-only, and cross-room rules', async () => {
    const { repo, service } = createMatchingHarness({ members: FOUR_MEMBERS });

    // Seed a second isolated room with only Claire and Dev.
    repo.seedRoom(createLobbyRoom(OTHER_ROOM_ID, 'u-claire'), FOUR_MEMBERS.slice(2, 4));

    // Deprecated saveExclusions still validates authentication first, then returns 410 without persistence.
    const unauth = await service.saveExclusions({
      auth: null,
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat'],
    });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.statusCode).toBe(401);

    const deprecated = await service.saveExclusions({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat'],
    });
    expect(deprecated).toEqual({
      ok: false,
      statusCode: 410,
      code: 'PERSONAL_EXCLUSIONS_DISABLED',
      message: 'Personal exclusions are no longer supported.',
    });

    const nonHostDraw = await service.startDraw({
      auth: { userId: 'u-bharat' },
      roomId: ROOM_ID,
    });
    expect(nonHostDraw.ok).toBe(false);
    if (!nonHostDraw.ok) {
      expect(nonHostDraw.statusCode).toBe(403);
      expect(nonHostDraw.code).toBe('HOST_ONLY');
    }

    const crossRoomDraw = await service.getMyDraw({
      auth: { userId: 'u-ananya' },
      roomId: OTHER_ROOM_ID,
    });
    expect(crossRoomDraw.ok).toBe(false);
    if (!crossRoomDraw.ok) expect(crossRoomDraw.statusCode).toBe(403);

    // Non-host cannot inspect wishlist readiness counts by calling startDraw prematurely.
    const pendingHarness = createMatchingHarness({
      members: FOUR_MEMBERS.map((m) =>
        m.userId === 'u-dev' ? { ...m, wishlist: null, rawWishlist: [] } : m
      ),
    });
    const nonHostPending = await pendingHarness.service.startDraw({
      auth: { userId: 'u-bharat' },
      roomId: ROOM_ID,
    });
    expect(nonHostPending.ok).toBe(false);
    if (!nonHostPending.ok) {
      expect(nonHostPending.statusCode).toBe(403);
      expect(nonHostPending.code).toBe('HOST_ONLY');
      expect(nonHostPending.pendingCount).toBeUndefined();
    }

    // Start draw legitimately, then verify dropped member access and non-host repair are blocked.
    const draw = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(draw.ok).toBe(true);

    const nonHostRepair = await service.repairAssignments({
      auth: { userId: 'u-bharat' },
      roomId: ROOM_ID,
      droppedUserId: 'u-claire',
    });
    expect(nonHostRepair.ok).toBe(false);
    if (!nonHostRepair.ok) {
      expect(nonHostRepair.statusCode).toBe(403);
      expect(nonHostRepair.code).toBe('HOST_ONLY');
    }

    repo.setMemberStatus(ROOM_ID, 'u-dev', 'DROPPED');
    const droppedAccess = await service.getMyDraw({
      auth: { userId: 'u-dev' },
      roomId: ROOM_ID,
    });
    expect(droppedAccess.ok).toBe(false);
    if (!droppedAccess.ok) {
      expect(droppedAccess.statusCode).toBe(403);
      expect(droppedAccess.code).toBe('INACTIVE_MEMBER');
    }
  });

  it('ignores legacy personal exclusions so previously impossible configurations succeed', async () => {
    // Previously impossible: u-ananya excluded both u-bharat and u-claire in a 3-member room.
    const legacyImpossible = createMatchingHarness({
      members: FOUR_MEMBERS.slice(0, 3),
      exclusions: new Map([
        ['u-ananya', new Set(['u-bharat', 'u-claire'])],
        ['u-bharat', new Set(['u-ananya', 'u-claire'])],
      ]),
    });

    const drawRes = await legacyImpossible.service.startDraw({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
    });
    expect(drawRes).toEqual({
      ok: true,
      data: { success: true, participantCount: 3, phase: 'DRAWN' },
    });

    const snapshot = await legacyImpossible.repo.getMatchingSnapshot(ROOM_ID);
    expect(snapshot?.assignments).toHaveLength(3);
    expect(new Set(snapshot?.assignments.map((a) => a.giverId))).toEqual(
      new Set(['u-ananya', 'u-bharat', 'u-claire'])
    );
    expect(new Set(snapshot?.assignments.map((a) => a.recipientId))).toEqual(
      new Set(['u-ananya', 'u-bharat', 'u-claire'])
    );
    for (const a of snapshot?.assignments ?? []) {
      expect(a.giverId).not.toBe(a.recipientId);
    }

    // Two active members with completed wishlists can draw one another.
    const twoMembers = createMatchingHarness({ members: FOUR_MEMBERS.slice(0, 2) });
    const twoDraw = await twoMembers.service.startDraw({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
    });
    expect(twoDraw).toEqual({
      ok: true,
      data: { success: true, participantCount: 2, phase: 'DRAWN' },
    });
  });

  it('excludes dropped members from draw and enforces wishlist readiness atomically', async () => {
    const cases: Array<{
      label: string;
      members: MatchingMember[];
      expectedReady: number;
      expectedTotal: number;
      expectedPending: number;
      expectedMessage: string;
    }> = [
      {
        label: 'null wishlist',
        members: FOUR_MEMBERS.map((m) =>
          m.userId === 'u-dev' ? { ...m, wishlist: null, rawWishlist: undefined } : m
        ),
        expectedReady: 3,
        expectedTotal: 4,
        expectedPending: 1,
        expectedMessage: 'Waiting for 1 participant to complete their wishlist.',
      },
      {
        label: 'empty array rawWishlist',
        members: FOUR_MEMBERS.map((m) =>
          m.userId === 'u-bharat' ? { ...m, wishlist: null, rawWishlist: [] } : m
        ),
        expectedReady: 3,
        expectedTotal: 4,
        expectedPending: 1,
        expectedMessage: 'Waiting for 1 participant to complete their wishlist.',
      },
      {
        label: 'whitespace-only wishlist string',
        members: FOUR_MEMBERS.map((m) =>
          m.userId === 'u-claire' ? { ...m, wishlist: '    ', rawWishlist: undefined } : m
        ),
        expectedReady: 3,
        expectedTotal: 4,
        expectedPending: 1,
        expectedMessage: 'Waiting for 1 participant to complete their wishlist.',
      },
      {
        label: 'empty string wishlist',
        members: FOUR_MEMBERS.map((m) =>
          m.userId === 'u-claire' ? { ...m, wishlist: '', rawWishlist: undefined } : m
        ),
        expectedReady: 3,
        expectedTotal: 4,
        expectedPending: 1,
        expectedMessage: 'Waiting for 1 participant to complete their wishlist.',
      },
      {
        label: 'array containing only empty/blank items',
        members: FOUR_MEMBERS.map((m) =>
          m.userId === 'u-claire' ? { ...m, wishlist: null, rawWishlist: ['', '   '] } : m
        ),
        expectedReady: 3,
        expectedTotal: 4,
        expectedPending: 1,
        expectedMessage: 'Waiting for 1 participant to complete their wishlist.',
      },
      {
        label: 'host missing wishlist',
        members: FOUR_MEMBERS.map((m) =>
          m.userId === HOST_USER_ID ? { ...m, wishlist: null, rawWishlist: [''] } : m
        ),
        expectedReady: 3,
        expectedTotal: 4,
        expectedPending: 1,
        expectedMessage: 'Waiting for 1 participant to complete their wishlist.',
      },
      {
        label: 'multiple pending wishlists',
        members: SIX_MEMBERS.map((m) =>
          m.userId === 'u-bharat' || m.userId === 'u-farhan'
            ? { ...m, wishlist: null, rawWishlist: [] }
            : m
        ),
        expectedReady: 4,
        expectedTotal: 6,
        expectedPending: 2,
        expectedMessage: 'Waiting for 2 participants to complete their wishlists.',
      },
    ];

    for (const c of cases) {
      const repo = new InMemoryMatchingRepository();
      repo.seedRoom(createLobbyRoom(), c.members);
      const generateId = vi.fn(createIdCounter());
      const service = new MatchingService({
        repo,
        generateAssignmentId: generateId,
        now: () => FIXED_NOW,
        randomInt: IDENTITY_RANDOM_INT,
      });

      const res = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
      expect(res, c.label).toEqual({
        ok: false,
        statusCode: 409,
        code: 'WISHLISTS_PENDING',
        message: c.expectedMessage,
        readyCount: c.expectedReady,
        totalCount: c.expectedTotal,
        pendingCount: c.expectedPending,
      });

      // Atomicity: room stays LOBBY, version unchanged, zero assignments & zero IDs generated.
      expect(generateId).not.toHaveBeenCalled();
      const snap = await repo.getMatchingSnapshot(ROOM_ID);
      expect(snap?.room.phase).toBe('LOBBY');
      expect(snap?.room.version).toBe(1);
      expect(snap?.assignments).toHaveLength(0);
    }

    // Dropped member with no wishlist is ignored, while mixed valid+empty items (["", "Tea"]) are ready.
    const mixedAndDropped = createMatchingHarness({
      members: [
        { userId: HOST_USER_ID, displayName: 'Ananya', wishlist: 'Tea', rawWishlist: ['', 'Tea'], status: 'ACTIVE' },
        { userId: 'u-bharat', displayName: 'Bharat', wishlist: 'Books', rawWishlist: ['Books'], status: 'ACTIVE' },
        { userId: 'u-claire', displayName: 'Claire', wishlist: null, rawWishlist: [], status: 'DROPPED' },
      ],
    });
    const okDraw = await mixedAndDropped.service.startDraw({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
    });
    expect(okDraw).toEqual({
      ok: true,
      data: { success: true, participantCount: 2, phase: 'DRAWN' },
    });

    // Minimum active participant count (< 2) still returns INSUFFICIENT_MEMBERS.
    const oneActive = createMatchingHarness({
      members: [FOUR_MEMBERS[0], { ...FOUR_MEMBERS[1], status: 'DROPPED' }],
    });
    const tooFew = await oneActive.service.startDraw({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
    });
    expect(tooFew.ok).toBe(false);
    if (!tooFew.ok) expect(tooFew.code).toBe('INSUFFICIENT_MEMBERS');
  });

  it('starts a valid draw atomically, blocks repeat draw, and satisfies Person 3 ComposerRepository contract', async () => {
    const { repo, service } = createMatchingHarness({ members: SIX_MEMBERS });

    const beforeDraw = await service.getMyDraw({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
    });
    expect(beforeDraw.ok).toBe(false);
    if (!beforeDraw.ok) expect(beforeDraw.statusCode).toBe(409);

    const draw = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(draw).toEqual({
      ok: true,
      data: { success: true, participantCount: 6, phase: 'DRAWN' },
    });

    const snapshot = await repo.getMatchingSnapshot(ROOM_ID);
    expect(snapshot?.room.phase).toBe('DRAWN');
    expect(snapshot?.room.version).toBe(2);
    expect(new Set(snapshot?.assignments.map((a) => a.assignmentId)).size).toBe(6);

    for (const assignment of snapshot?.assignments ?? []) {
      const incoming = await repo.getIncomingAssignment(ROOM_ID, assignment.recipientId);
      expect(incoming).toEqual(assignment);
    }

    const repeat = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) expect(repeat.statusCode).toBe(409);

    const myDraw = await service.getMyDraw({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
    });
    expect(myDraw.ok).toBe(true);
    if (myDraw.ok) {
      expect(myDraw.data.reassigned).toBe(false);
      expect(typeof myDraw.data.recipient.displayName).toBe('string');
      expect('giverId' in myDraw.data).toBe(false);
      expect('recipientId' in myDraw.data).toBe(false);
    }

    // Compile-time + runtime check against Person 3's ActiveAssignment interface.
    const composerLookup: ServiceLookupFn = (roomId, giverId) =>
      service.getActiveAssignment(roomId, giverId);
    const active = await composerLookup(ROOM_ID, 'u-ananya');
    expect(active).not.toBeNull();
    expect(active?.giverId).toBe('u-ananya');
    expect(typeof active?.recipientName).toBe('string');
    expect(await composerLookup(ROOM_ID, 'u-nonexistent')).toBeNull();

    // Nullable wishlist handling in getMyDraw for historical/cleared wishlist.
    repo.setMemberWishlist(ROOM_ID, active!.recipientId, []);
    const nullableDraw = await service.getMyDraw({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
    });
    expect(nullableDraw.ok).toBe(true);
    if (nullableDraw.ok) {
      expect(nullableDraw.data.recipient.wishlist).toBeNull();
    }
  });

  it('ignores legacy exclusions during dropout repair while preserving sealed-card protection and reveal lock', async () => {
    // Legacy exclusions would previously make repair impossible after dropping u-bharat,
    // but unrestricted repair now succeeds cleanly.
    const { repo, service } = createMatchingHarness({
      members: FOUR_MEMBERS,
      exclusions: new Map([['u-ananya', new Set(['u-claire', 'u-dev'])]]),
    });
    await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

    const repairOk = await service.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: 'u-bharat',
    });
    expect(repairOk.ok).toBe(true);

    // Seal Ananya's new card to her recipient; dropping that recipient requires consent.
    const ananyaAssignment = await repo.getActiveAssignment(ROOM_ID, 'u-ananya');
    expect(ananyaAssignment).not.toBeNull();
    repo.setCard(ROOM_ID, {
      assignmentId: ananyaAssignment!.assignmentId,
      status: 'SEALED',
      version: 2,
    });

    const consentResult = await service.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: ananyaAssignment!.recipientId,
    });
    expect(consentResult.ok).toBe(false);
    if (!consentResult.ok) {
      expect(consentResult.statusCode).toBe(409);
      expect(consentResult.code).toBe('SEALED_CONSENT_REQUIRED');
      expect(consentResult.requiresConsent).toBe(true);
    }

    const targetMember = await repo.getMember(ROOM_ID, ananyaAssignment!.recipientId);
    expect(targetMember?.status).toBe('ACTIVE');

    // After REVEALED, repair is blocked.
    repo.setRoomPhase(ROOM_ID, 'REVEALED');
    const afterReveal = await service.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: ananyaAssignment!.recipientId,
    });
    expect(afterReveal.ok).toBe(false);
    if (!afterReveal.ok) {
      expect(afterReveal.statusCode).toBe(409);
      expect(afterReveal.code).toBe('INVALID_ROOM_PHASE');
    }
  });
});
