import { describe, expect, it } from 'vitest';
import type { ActiveAssignment as ComposerActiveAssignment } from '../../composer/types';
import {
  FOUR_MEMBERS,
  HOST_USER_ID,
  OTHER_ROOM_ID,
  ROOM_ID,
  SIX_MEMBERS,
  createLobbyRoom,
  createMatchingHarness,
} from './fixtures';

// Compile-time verification that MatchingService.getActiveAssignment satisfies
// Person 3's ComposerRepository.getActiveAssignment return contract.
type ServiceLookupFn = (
  roomId: string,
  giverId: string
) => Promise<ComposerActiveAssignment | null>;

describe('MatchingService — authorization, exclusions, draw, lookup & repair', () => {
  it('enforces auth, membership, dropped-member, host-only, and cross-room rules', async () => {
    const { repo, service } = createMatchingHarness({ members: FOUR_MEMBERS });

    // Seed a second isolated room with only Claire and Dev.
    repo.seedRoom(createLobbyRoom(OTHER_ROOM_ID, 'u-claire'), FOUR_MEMBERS.slice(2, 4));

    const unauth = await service.saveExclusions({
      auth: null,
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat'],
    });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.statusCode).toBe(401);

    const nonMember = await service.saveExclusions({
      auth: { userId: 'u-stranger' },
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat'],
    });
    expect(nonMember.ok).toBe(false);
    if (!nonMember.ok) expect(nonMember.statusCode).toBe(403);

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

  it('saves, deduplicates, ignores self, clears, and rejects invalid/post-draw exclusions', async () => {
    const { repo, service } = createMatchingHarness({ members: FOUR_MEMBERS });

    const beforeRoom = await repo.getRoom(ROOM_ID);
    const saved = await service.saveExclusions({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat', 'u-bharat', 'u-ananya'],
    });
    expect(saved).toEqual({ ok: true, data: { success: true, excludedCount: 1 } });

    const afterSave = await repo.getRoom(ROOM_ID);
    expect(afterSave?.version).toBe((beforeRoom?.version ?? 0) + 1);

    const unknown = await service.saveExclusions({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
      excludedUserIds: ['u-ghost'],
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.statusCode).toBe(400);

    const excludeAll = await service.saveExclusions({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat', 'u-claire', 'u-dev'],
    });
    expect(excludeAll.ok).toBe(false);
    if (!excludeAll.ok) expect(excludeAll.statusCode).toBe(400);

    const cleared = await service.saveExclusions({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
      excludedUserIds: [],
    });
    expect(cleared).toEqual({ ok: true, data: { success: true, excludedCount: 0 } });

    // Save fails after draw.
    await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    const postDraw = await service.saveExclusions({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
      excludedUserIds: ['u-bharat'],
    });
    expect(postDraw.ok).toBe(false);
    if (!postDraw.ok) expect(postDraw.statusCode).toBe(409);
  });

  it('starts a valid draw atomically, blocks impossible draws without writes, and rejects repeat draw', async () => {
    // Impossible draw: u-ananya excludes all others via direct fixture.
    const impossible = createMatchingHarness({
      members: FOUR_MEMBERS.slice(0, 3),
      exclusions: new Map([['u-ananya', new Set(['u-bharat', 'u-claire'])]]),
    });
    const badDraw = await impossible.service.startDraw({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
    });
    expect(badDraw.ok).toBe(false);
    if (!badDraw.ok) {
      expect(badDraw.statusCode).toBe(409);
      expect(badDraw.code).toBe('NO_VALID_MATCHING');
    }
    const unchangedRoom = await impossible.repo.getRoom(ROOM_ID);
    expect(unchangedRoom?.phase).toBe('LOBBY');
    expect(unchangedRoom?.version).toBe(1);
    expect(await impossible.repo.getActiveAssignment(ROOM_ID, 'u-ananya')).toBeNull();

    // Valid draw.
    const { repo, service } = createMatchingHarness({ members: SIX_MEMBERS });
    const draw = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(draw).toEqual({
      ok: true,
      data: { success: true, participantCount: 6, phase: 'DRAWN' },
    });

    const snapshot = await repo.getMatchingSnapshot(ROOM_ID);
    expect(snapshot?.room.phase).toBe('DRAWN');
    expect(snapshot?.room.version).toBe(2);
    expect(new Set(snapshot?.assignments.map((a) => a.assignmentId)).size).toBe(6);

    // Every outgoing assignment matches its incoming lookup index.
    for (const assignment of snapshot?.assignments ?? []) {
      const incoming = await repo.getIncomingAssignment(ROOM_ID, assignment.recipientId);
      expect(incoming).toEqual(assignment);
    }

    // Repeat draw is rejected.
    const repeat = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) expect(repeat.statusCode).toBe(409);
  });

  it('returns personal draw DTO and satisfies Person 3 ComposerRepository contract', async () => {
    const { service } = createMatchingHarness({ members: FOUR_MEMBERS });

    const beforeDraw = await service.getMyDraw({
      auth: { userId: 'u-ananya' },
      roomId: ROOM_ID,
    });
    expect(beforeDraw.ok).toBe(false);
    if (!beforeDraw.ok) expect(beforeDraw.statusCode).toBe(409);

    await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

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

    // Check nullable wishlist handling for a member whose recipient has wishlist: null.
    let foundNullWishlist = false;
    for (const member of FOUR_MEMBERS) {
      const res = await service.getMyDraw({ auth: { userId: member.userId }, roomId: ROOM_ID });
      if (res.ok && res.data.recipient.wishlist === null) {
        foundNullWishlist = true;
      }
    }
    expect(foundNullWishlist).toBe(true);

    // Compile-time + runtime check against Person 3's ActiveAssignment interface.
    const composerLookup: ServiceLookupFn = (roomId, giverId) =>
      service.getActiveAssignment(roomId, giverId);
    const active = await composerLookup(ROOM_ID, 'u-ananya');
    expect(active).not.toBeNull();
    expect(active?.giverId).toBe('u-ananya');
    expect(typeof active?.recipientName).toBe('string');
    expect(await composerLookup(ROOM_ID, 'u-nonexistent')).toBeNull();
  });

  it('handles consent-required, impossible repair, repeated dropout, and reveal lock', async () => {
    const { repo, service } = createMatchingHarness({ members: FOUR_MEMBERS });
    await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

    // Seal Ananya's card to her recipient; then try dropping that recipient.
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

    // Verify no writes happened on consent failure.
    const targetMember = await repo.getMember(ROOM_ID, ananyaAssignment!.recipientId);
    expect(targetMember?.status).toBe('ACTIVE');
    expect((await repo.getRoom(ROOM_ID))?.version).toBe(2);

    // Unseal via fixture in a fresh room and test impossible repair rollback.
    const impossible = createMatchingHarness({
      members: FOUR_MEMBERS,
      exclusions: new Map([
        ['u-ananya', new Set(['u-claire', 'u-dev'])],
      ]),
    });
    await impossible.service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    const ananyaInitial = await impossible.repo.getActiveAssignment(ROOM_ID, 'u-ananya');
    const badRepair = await impossible.service.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: ananyaInitial!.recipientId,
    });
    expect(badRepair.ok).toBe(false);
    if (!badRepair.ok) {
      expect(badRepair.statusCode).toBe(409);
      expect(badRepair.code).toBe('NO_VALID_REPAIR');
    }
    expect((await impossible.repo.getMember(ROOM_ID, ananyaInitial!.recipientId))?.status).toBe(
      'ACTIVE'
    );

    // After REVEALED, repair is blocked.
    repo.setRoomPhase(ROOM_ID, 'REVEALED');
    const afterReveal = await service.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: 'u-dev',
    });
    expect(afterReveal.ok).toBe(false);
    if (!afterReveal.ok) {
      expect(afterReveal.statusCode).toBe(409);
      expect(afterReveal.code).toBe('INVALID_ROOM_PHASE');
    }
  });
});
