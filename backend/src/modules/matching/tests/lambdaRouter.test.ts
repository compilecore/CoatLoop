import { describe, expect, it } from 'vitest';
import { handleMatchingEvent, type HttpApiEvent } from '../lambdaRouter';
import { InMemoryMatchingRepository } from '../repositories/inMemoryMatchingRepository';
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

function makeEvent(
  method: string,
  path: string,
  options?: {
    sub?: unknown;
    body?: string | null;
    headers?: Record<string, string | undefined>;
    isBase64Encoded?: boolean;
  }
): HttpApiEvent {
  return {
    rawPath: path,
    body: options?.body ?? null,
    isBase64Encoded: options?.isBase64Encoded,
    headers: options?.headers,
    requestContext: {
      http: { method, path },
      ...(options?.sub !== undefined
        ? { authorizer: { jwt: { claims: { sub: options.sub } } } }
        : {}),
    },
  };
}

function setupRouterService() {
  const repo = new InMemoryMatchingRepository();
  repo.seedRoom(createLobbyRoom(), FOUR_MEMBERS);
  const service = new MatchingService({
    repo,
    generateAssignmentId: createIdCounter(),
    now: () => FIXED_NOW,
    randomInt: IDENTITY_RANDOM_INT,
  });
  return { repo, service };
}

describe('handleMatchingEvent Lambda router', () => {
  it('returns null for unrelated routes so shared Lambda can fall through', async () => {
    const { service } = setupRouterService();

    expect(
      await handleMatchingEvent(
        makeEvent('GET', `/rooms/${ROOM_ID}/me/draft`, { sub: HOST_USER_ID }),
        service
      )
    ).toBeNull();

    expect(
      await handleMatchingEvent(
        makeEvent('GET', `/rooms/${ROOM_ID}/draw`, { sub: HOST_USER_ID }),
        service
      )
    ).toBeNull();
  });

  it('rejects missing/unverified authorizer and ignores dev/body spoofing headers', async () => {
    const { service } = setupRouterService();

    const noAuth = await handleMatchingEvent(
      makeEvent('POST', `/rooms/${ROOM_ID}/draw`, {
        headers: { 'x-dev-user-id': HOST_USER_ID },
        body: JSON.stringify({ userId: HOST_USER_ID, isHost: true }),
      }),
      service
    );
    expect(noAuth?.statusCode).toBe(401);
    expect(JSON.parse(noAuth!.body)).toEqual({
      success: false,
      code: 'UNAUTHENTICATED',
      message: 'Authentication is required.',
    });
  });

  it('dispatches matching routes using trusted Cognito claims, deprecates exclusions with 410, and returns safe DTOs', async () => {
    const { service } = setupRouterService();

    // 1. PUT /rooms/{id}/me/exclusions is deprecated (410 Gone) without DB writes
    const exclRes = await handleMatchingEvent(
      makeEvent('PUT', `/rooms/${ROOM_ID}/me/exclusions`, {
        sub: 'u-bharat',
        body: JSON.stringify({ excludedUserIds: ['u-claire'], userId: HOST_USER_ID }),
      }),
      service
    );
    expect(exclRes?.statusCode).toBe(410);
    expect(JSON.parse(exclRes!.body)).toEqual({
      success: false,
      code: 'PERSONAL_EXCLUSIONS_DISABLED',
      message: 'Personal exclusions are no longer supported.',
    });

    // 2. POST /rooms/{id}/draw (non-host rejected)
    const nonHostDraw = await handleMatchingEvent(
      makeEvent('POST', `/rooms/${ROOM_ID}/draw`, { sub: 'u-bharat' }),
      service
    );
    expect(nonHostDraw?.statusCode).toBe(403);

    // 2b. POST /rooms/{id}/draw (host succeeds)
    const drawRes = await handleMatchingEvent(
      makeEvent('POST', `/rooms/${ROOM_ID}/draw`, { sub: HOST_USER_ID }),
      service
    );
    expect(drawRes?.statusCode).toBe(200);
    expect(JSON.parse(drawRes!.body)).toEqual({
      success: true,
      participantCount: 4,
      phase: 'DRAWN',
    });

    // 3. GET /rooms/{id}/me/draw
    const myDrawRes = await handleMatchingEvent(
      makeEvent('GET', `/rooms/${ROOM_ID}/me/draw`, { sub: 'u-ananya' }),
      service
    );
    expect(myDrawRes?.statusCode).toBe(200);
    const myDrawBody = JSON.parse(myDrawRes!.body) as Record<string, unknown>;
    expect(myDrawBody).toHaveProperty('assignmentId');
    expect(myDrawBody).toHaveProperty('recipient');
    expect(myDrawBody).not.toHaveProperty('giverId');
    expect(myDrawBody).not.toHaveProperty('assignments');

    // 4. POST /rooms/{id}/repair (supports base64 JSON body, room version is 2 after draw)
    const rawRepair = JSON.stringify({ droppedUserId: 'u-claire', expectedVersion: 2 });
    const repairRes = await handleMatchingEvent(
      makeEvent('POST', `/rooms/${ROOM_ID}/repair`, {
        sub: HOST_USER_ID,
        body: Buffer.from(rawRepair, 'utf8').toString('base64'),
        isBase64Encoded: true,
      }),
      service
    );
    expect(repairRes?.statusCode).toBe(200);
    const repairBody = JSON.parse(repairRes!.body) as Record<string, unknown>;
    expect(Object.keys(repairBody).sort()).toEqual([
      'changedCount',
      'preservedCount',
      'requiresConsent',
      'success',
    ]);
  });

  it('returns 410 for deprecated exclusions even on malformed JSON and 500 safely when TABLE_NAME is missing', async () => {
    const { service } = setupRouterService();

    const deprecatedExcl = await handleMatchingEvent(
      makeEvent('PUT', `/rooms/${ROOM_ID}/me/exclusions`, {
        sub: HOST_USER_ID,
        body: '{bad-json',
      }),
      service
    );
    expect(deprecatedExcl?.statusCode).toBe(410);

    const badRepairJson = await handleMatchingEvent(
      makeEvent('POST', `/rooms/${ROOM_ID}/repair`, {
        sub: HOST_USER_ID,
        body: '{bad-json',
      }),
      service
    );
    expect(badRepairJson?.statusCode).toBe(400);

    const prevTable = process.env.TABLE_NAME;
    delete process.env.TABLE_NAME;
    try {
      const noConfig = await handleMatchingEvent(
        makeEvent('POST', `/rooms/${ROOM_ID}/draw`, { sub: HOST_USER_ID })
      );
      expect(noConfig?.statusCode).toBe(500);
      expect(JSON.parse(noConfig!.body)).toEqual({
        success: false,
        code: 'CONFIGURATION_ERROR',
        message: 'Server configuration error.',
      });
    } finally {
      if (prevTable !== undefined) process.env.TABLE_NAME = prevTable;
    }
  });
});
