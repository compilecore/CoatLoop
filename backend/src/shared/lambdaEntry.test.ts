import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpApiEvent } from '../modules/composer/lambdaRouter';

const mocks = vi.hoisted(() => ({
  rooms: vi.fn(),
  matching: vi.fn(),
  composer: vi.fn(),
  reveal: vi.fn(),
}));

vi.mock('../modules/matching/lambdaRouter', () => ({ handleMatchingEvent: mocks.matching }));
vi.mock('../modules/rooms/lambda', () => ({ handler: mocks.rooms }));
vi.mock('../modules/composer/lambdaRouter', () => ({ handleComposerEvent: mocks.composer }));
vi.mock('../modules/reveal/lambdaRouter', () => ({ handleRevealEvent: mocks.reveal }));

import { handler } from './lambdaEntry';

const ok = (message: string) => ({
  statusCode: 200,
  headers: {},
  body: JSON.stringify({ message }),
});

const event = (
  method: string,
  path: string,
  userId: unknown = 'verified-user'
): HttpApiEvent => ({
  rawPath: path,
  requestContext: {
    http: { method },
    authorizer: { jwt: { claims: { sub: userId } } },
  },
});

describe('shared Lambda routing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.matching.mockResolvedValue(null);
    mocks.composer.mockResolvedValue(null);
    mocks.reveal.mockResolvedValue(null);
    mocks.rooms.mockResolvedValue(ok('rooms'));
  });

  it('rejects requests without a verified user', async () => {
    const unauthenticated = event('POST', '/rooms', '');
    unauthenticated.headers = { 'x-dev-user-id': 'attacker' };

    expect((await handler({ ...unauthenticated, rawPath: '/rooms/r/draw' })).statusCode).toBe(401);
    expect((await handler(unauthenticated)).statusCode).toBe(401);
    expect(mocks.matching).not.toHaveBeenCalled();
    expect(mocks.rooms).not.toHaveBeenCalled();
    expect(mocks.composer).not.toHaveBeenCalled();
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', '/rooms'],
    ['POST', '/join'],
    ['GET', '/rooms/r/status'],
    ['PUT', '/rooms/r/me/wishlist'],
    ['POST', '/rooms/r/members/u/drop'],
  ])('routes %s %s to rooms', async (method, path) => {
    const request = event(method, path);
    expect(await handler(request)).toEqual(ok('rooms'));
    expect(mocks.rooms).toHaveBeenCalledWith(request);
    expect(mocks.composer).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/rooms/r/me/draft'],
    ['PUT', '/rooms/r/me/draft'],
    ['POST', '/rooms/r/me/upload'],
    ['POST', '/rooms/r/me/seal'],
  ])('routes %s %s to composer', async (method, path) => {
    mocks.composer.mockResolvedValue(ok('composer'));
    const request = event(method, path);

    expect(await handler(request)).toEqual(ok('composer'));
    expect(mocks.composer).toHaveBeenCalledWith(request);
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it.each([
    ['PUT', '/rooms/r/me/exclusions'],
    ['POST', '/rooms/r/draw'],
    ['GET', '/rooms/r/me/draw'],
    ['POST', '/rooms/r/repair'],
  ])('routes %s %s to matching', async (method, path) => {
    const request = event(method, path);
    mocks.matching.mockResolvedValue(ok('matching'));

    expect(await handler(request)).toEqual(ok('matching'));
    expect(mocks.matching).toHaveBeenCalledWith(request);
    expect(mocks.composer).not.toHaveBeenCalled();
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it('propagates matching conflicts without falling through', async () => {
    const conflict = { ...ok('SEALED_CONSENT_REQUIRED'), statusCode: 409 };
    mocks.matching.mockResolvedValue(conflict);

    expect(await handler(event('POST', '/rooms/r/repair'))).toEqual(conflict);
    expect(mocks.composer).not.toHaveBeenCalled();
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', '/rooms/r/me/gift'],
    ['POST', '/rooms/r/me/open'],
    ['GET', '/rooms/r/me/signature'],
  ])('routes %s %s to Reveal', async (method, path) => {
    const request = event(method, path);
    mocks.reveal.mockResolvedValue(ok('reveal'));

    expect(await handler(request)).toEqual(ok('reveal'));
    expect(mocks.reveal).toHaveBeenCalledWith(request);
  });

  it('returns 404 for unmounted routes', async () => {
    expect((await handler(event('GET', '/rooms/r/unknown'))).statusCode).toBe(404);
  });

  it('returns a generic error without leaking private details', async () => {
    mocks.composer.mockRejectedValue(new Error('private letter'));
    const response = await handler(event('GET', '/rooms/r/me/draft'));

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('private letter');
  });
});
