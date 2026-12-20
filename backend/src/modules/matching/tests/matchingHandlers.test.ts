import { describe, expect, it } from 'vitest';
import { getMyDrawHandler } from '../handlers/getMyDraw';
import { repairAssignmentsHandler } from '../handlers/repairAssignments';
import { saveExclusionsHandler } from '../handlers/saveExclusions';
import { startDrawHandler } from '../handlers/startDraw';
import { MatchingService } from '../services/matchingService';
import type { MatchingRepository } from '../repositories/matchingRepository';
import { FOUR_MEMBERS, HOST_USER_ID, ROOM_ID, createMatchingHarness } from './fixtures';

describe('Matching HTTP handlers — validation, status codes & privacy', () => {
  it('enforces auth/role, deprecates saveExclusions with 410, and exposes safe DTOs', async () => {
    const { service } = createMatchingHarness({ members: FOUR_MEMBERS });

    expect(
      (
        await saveExclusionsHandler(
          { auth: null, roomId: ROOM_ID, body: { excludedUserIds: [] } },
          service
        )
      ).statusCode
    ).toBe(401);

    const deprecatedRes = await saveExclusionsHandler(
      { auth: { userId: 'u-ananya' }, roomId: ROOM_ID, body: { excludedUserIds: ['u-bharat'] } },
      service
    );
    expect(deprecatedRes.statusCode).toBe(410);
    expect(deprecatedRes.body).toEqual({
      success: false,
      code: 'PERSONAL_EXCLUSIONS_DISABLED',
      message: 'Personal exclusions are no longer supported.',
    });

    // Non-host passing fake host flags in body is still rejected by startDrawHandler/service.
    const fakeHostDraw = await startDrawHandler(
      { auth: { userId: 'u-bharat' }, roomId: ROOM_ID },
      service
    );
    expect(fakeHostDraw.statusCode).toBe(403);

    const draw = await startDrawHandler(
      { auth: { userId: HOST_USER_ID }, roomId: ROOM_ID },
      service
    );
    expect(draw.statusCode).toBe(200);
    expect(draw.body).toEqual({
      success: true,
      participantCount: 4,
      phase: 'DRAWN',
    });

    // Browser-facing personal draw response leaks no other users' data or giver info.
    const myDraw = await getMyDrawHandler(
      { auth: { userId: 'u-ananya' }, roomId: ROOM_ID },
      service
    );
    expect(myDraw.statusCode).toBe(200);
    const body = myDraw.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['assignmentId', 'reassigned', 'recipient']);
    expect(body).not.toHaveProperty('assignments');
    expect(body).not.toHaveProperty('giverId');
    expect(body).not.toHaveProperty('exclusions');

    // Non-host sending fake isHost/force/ignoreSealedCards flags in repair body is rejected.
    const fakeRepair = await repairAssignmentsHandler(
      {
        auth: { userId: 'u-bharat' },
        roomId: ROOM_ID,
        body: {
          droppedUserId: 'u-claire',
          isHost: true,
          force: true,
          ignoreSealedCards: true,
          consentGranted: true,
        },
      },
      service
    );
    expect(fakeRepair.statusCode).toBe(403);

    // Invalid expectedVersion type returns 400.
    const badVersion = await repairAssignmentsHandler(
      {
        auth: { userId: HOST_USER_ID },
        roomId: ROOM_ID,
        body: { droppedUserId: 'u-claire', expectedVersion: 'abc' },
      },
      service
    );
    expect(badVersion.statusCode).toBe(400);

    // Host repair summary exposes aggregate counts only (no assignment IDs or pairings).
    const repair = await repairAssignmentsHandler(
      {
        auth: { userId: HOST_USER_ID },
        roomId: ROOM_ID,
        body: { droppedUserId: 'u-claire', ignoreSealedCards: true },
      },
      service
    );
    expect(repair.statusCode).toBe(200);
    const repairBody = repair.body as Record<string, unknown>;
    expect(Object.keys(repairBody).sort()).toEqual([
      'changedCount',
      'preservedCount',
      'requiresConsent',
      'success',
    ]);
    expect(repairBody).not.toHaveProperty('assignments');
    expect(repairBody).not.toHaveProperty('newAssignmentIds');
    expect(repairBody).not.toHaveProperty('supersededAssignmentIds');
  });

  it('returns 409 WISHLISTS_PENDING with readiness counts and no private wishlist content or names', async () => {
    const { service } = createMatchingHarness({
      members: FOUR_MEMBERS.map((m) =>
        m.userId === 'u-bharat' || m.userId === 'u-dev'
          ? { ...m, wishlist: null, rawWishlist: [] }
          : m
      ),
    });

    const res = await startDrawHandler(
      { auth: { userId: HOST_USER_ID }, roomId: ROOM_ID },
      service
    );
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      success: false,
      code: 'WISHLISTS_PENDING',
      message: 'Waiting for 2 participants to complete their wishlists.',
      readyCount: 2,
      totalCount: 4,
      pendingCount: 2,
    });
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('Bharat');
    expect(serialized).not.toContain('Dev');
    expect(serialized).not.toContain('Books');
  });

  it('catches unexpected repository errors and returns safe 500 without stack traces', async () => {
    const brokenRepo: MatchingRepository = {
      async getRoom() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async getMember() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async getMatchingSnapshot() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async getActiveAssignment() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async getIncomingAssignment() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async saveExclusionsConditional() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async commitDraw() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
      async commitRepair() {
        throw new Error('SECRET_DB_PASSWORD_LEAK');
      },
    };
    const brokenService = new MatchingService({ repo: brokenRepo });

    const res = await startDrawHandler(
      { auth: { userId: HOST_USER_ID }, roomId: ROOM_ID },
      brokenService
    );
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('SECRET_DB_PASSWORD_LEAK');
    expect(res.body).toEqual({
      success: false,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    });
  });
});
