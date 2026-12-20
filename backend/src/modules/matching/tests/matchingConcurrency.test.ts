import { describe, expect, it } from 'vitest';
import { InMemoryMatchingRepository } from '../repositories/inMemoryMatchingRepository';
import type { MatchingRepository } from '../repositories/matchingRepository';
import { MatchingService } from '../services/matchingService';
import {
  FIXED_NOW,
  FOUR_MEMBERS,
  HOST_USER_ID,
  IDENTITY_RANDOM_INT,
  ROOM_ID,
  createIdCounter,
  createLobbyRoom,
} from './fixtures';

/**
 * Deterministic repository wrapper that invokes a synchronous interleaving hook
 * immediately before a conditional commit so concurrency conflicts are tested
 * with zero timers, delays, or flakiness.
 */
function wrapWithBeforeCommitHook(
  base: InMemoryMatchingRepository,
  hooks: {
    beforeDraw?: () => void;
    beforeRepair?: () => void;
  }
): MatchingRepository {
  return {
    getRoom: (roomId) => base.getRoom(roomId),
    getMember: (roomId, userId) => base.getMember(roomId, userId),
    getMatchingSnapshot: (roomId) => base.getMatchingSnapshot(roomId),
    getActiveAssignment: (roomId, giverId) => base.getActiveAssignment(roomId, giverId),
    getIncomingAssignment: (roomId, recipientId) => base.getIncomingAssignment(roomId, recipientId),
    saveExclusionsConditional: (cmd) => base.saveExclusionsConditional(cmd),
    async commitDraw(cmd) {
      hooks.beforeDraw?.();
      return base.commitDraw(cmd);
    },
    async commitRepair(cmd) {
      hooks.beforeRepair?.();
      return base.commitRepair(cmd);
    },
  };
}

function setupRoom(members = FOUR_MEMBERS) {
  const repo = new InMemoryMatchingRepository();
  repo.seedRoom(createLobbyRoom(), members);
  return repo;
}

describe('Matching concurrency & optimistic locking simulations', () => {
  it('allows only one of two simultaneous startDraw requests to commit', async () => {
    const repo = setupRoom();
    const service = new MatchingService({
      repo,
      generateAssignmentId: createIdCounter(),
      now: () => FIXED_NOW,
      randomInt: IDENTITY_RANDOM_INT,
    });

    const [first, second] = await Promise.all([
      service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID }),
      service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID }),
    ]);

    const successes = [first, second].filter((r) => r.ok);
    const conflicts = [first, second].filter((r) => !r.ok && r.statusCode === 409);

    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect((await repo.getRoom(ROOM_ID))?.version).toBe(2);
    expect((await repo.getMatchingSnapshot(ROOM_ID))?.assignments).toHaveLength(4);
  });

  it('rejects draw commit when a participant wishlist changes without bumping room version', async () => {
    const repo = setupRoom();
    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeDraw: () => {
        repo.setMemberWishlist(ROOM_ID, 'u-bharat', ['Updated scarf'], false);
      },
    });
    const service = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter(),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.statusCode).toBe(409);
      expect(result.code).toBe('VERSION_CONFLICT');
    }
    expect((await repo.getRoom(ROOM_ID))?.phase).toBe('LOBBY');
    expect((await repo.getRoom(ROOM_ID))?.version).toBe(1);
    expect((await repo.getMatchingSnapshot(ROOM_ID))?.assignments).toHaveLength(0);
  });

  it('rejects draw commit when a participant wishlist is cleared before commit', async () => {
    const repo = setupRoom();
    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeDraw: () => {
        repo.setMemberWishlist(ROOM_ID, 'u-claire', [], false);
      },
    });
    const service = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter(),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(409);
    expect((await repo.getRoom(ROOM_ID))?.phase).toBe('LOBBY');
    expect((await repo.getMatchingSnapshot(ROOM_ID))?.assignments).toHaveLength(0);
  });

  it('does not fail draw when legacy exclusion records exist without version bump', async () => {
    const repo = setupRoom();
    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeDraw: () => {
        repo.setExclusions(ROOM_ID, 'u-ananya', ['u-bharat'], false);
      },
    });
    const service = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter(),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(result.ok).toBe(true);
    expect((await repo.getRoom(ROOM_ID))?.phase).toBe('DRAWN');
  });

  it('rejects draw commit when a new participant joins concurrently', async () => {
    const repo = setupRoom();
    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeDraw: () => {
        repo.addMember(ROOM_ID, {
          userId: 'u-late',
          displayName: 'Late Joiner',
          wishlist: 'Mug',
          rawWishlist: ['Mug'],
          status: 'ACTIVE',
        });
      },
    });
    const service = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter(),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(409);
    expect((await repo.getRoom(ROOM_ID))?.phase).toBe('LOBBY');
    expect((await repo.getMatchingSnapshot(ROOM_ID))?.assignments).toHaveLength(0);
  });

  it('rejects repair commit when a giver seals their card concurrently', async () => {
    const repo = setupRoom();
    const baseService = new MatchingService({
      repo,
      generateAssignmentId: createIdCounter('draw'),
      randomInt: IDENTITY_RANDOM_INT,
    });
    await baseService.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

    const ananyaAssignment = await repo.getActiveAssignment(ROOM_ID, 'u-ananya');
    expect(ananyaAssignment).not.toBeNull();
    repo.setCard(ROOM_ID, {
      assignmentId: ananyaAssignment!.assignmentId,
      status: 'DRAFT',
      version: 1,
    });

    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeRepair: () => {
        repo.setCard(ROOM_ID, {
          assignmentId: ananyaAssignment!.assignmentId,
          status: 'SEALED',
          version: 2,
        });
      },
    });
    const racingService = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter('rep'),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await racingService.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: 'u-bharat',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(409);
    expect((await repo.getMember(ROOM_ID, 'u-bharat'))?.status).toBe('ACTIVE');
  });

  it('rejects repair commit when a draft is created where none existed during snapshot', async () => {
    const repo = setupRoom();
    const baseService = new MatchingService({
      repo,
      generateAssignmentId: createIdCounter('draw'),
      randomInt: IDENTITY_RANDOM_INT,
    });
    await baseService.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

    const ananyaAssignment = await repo.getActiveAssignment(ROOM_ID, 'u-ananya');
    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeRepair: () => {
        repo.setCard(ROOM_ID, {
          assignmentId: ananyaAssignment!.assignmentId,
          status: 'DRAFT',
          version: 1,
        });
      },
    });
    const racingService = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter('rep'),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await racingService.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: 'u-bharat',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(409);
    expect((await repo.getMember(ROOM_ID, 'u-bharat'))?.status).toBe('ACTIVE');
  });

  it('rejects repair commit when reveal starts concurrently', async () => {
    const repo = setupRoom();
    const baseService = new MatchingService({
      repo,
      generateAssignmentId: createIdCounter('draw'),
      randomInt: IDENTITY_RANDOM_INT,
    });
    await baseService.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

    const wrapped = wrapWithBeforeCommitHook(repo, {
      beforeRepair: () => {
        repo.setRoomPhase(ROOM_ID, 'REVEALED');
      },
    });
    const racingService = new MatchingService({
      repo: wrapped,
      generateAssignmentId: createIdCounter('rep'),
      randomInt: IDENTITY_RANDOM_INT,
    });

    const result = await racingService.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: 'u-bharat',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(409);
    expect((await repo.getMember(ROOM_ID, 'u-bharat'))?.status).toBe('ACTIVE');
  });

  it('allows only one of two concurrent dropout repairs against the same version', async () => {
    const repo = setupRoom();
    const service = new MatchingService({
      repo,
      generateAssignmentId: createIdCounter('id'),
      randomInt: IDENTITY_RANDOM_INT,
    });
    await service.startDraw({ auth: { userId: HOST_USER_ID }, roomId: ROOM_ID });

    const [first, second] = await Promise.all([
      service.repairAssignments({
        auth: { userId: HOST_USER_ID },
        roomId: ROOM_ID,
        droppedUserId: 'u-bharat',
        expectedVersion: 2,
      }),
      service.repairAssignments({
        auth: { userId: HOST_USER_ID },
        roomId: ROOM_ID,
        droppedUserId: 'u-bharat',
        expectedVersion: 2,
      }),
    ]);

    const successes = [first, second].filter((r) => r.ok);
    const conflicts = [first, second].filter((r) => !r.ok && r.statusCode === 409);

    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect((await repo.getRoom(ROOM_ID))?.version).toBe(3);

    // Repeating the same dropout afterwards fails cleanly.
    const repeated = await service.repairAssignments({
      auth: { userId: HOST_USER_ID },
      roomId: ROOM_ID,
      droppedUserId: 'u-bharat',
    });
    expect(repeated.ok).toBe(false);
    if (!repeated.ok) {
      expect(repeated.statusCode).toBe(409);
      expect(repeated.code).toBe('MEMBER_ALREADY_DROPPED');
    }
  });
});
