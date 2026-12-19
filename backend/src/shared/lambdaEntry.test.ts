import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpApiEvent } from '../modules/composer/lambdaRouter';

const mocks = vi.hoisted(() => ({ rooms: vi.fn(), composer: vi.fn() }));
vi.mock('../modules/rooms/lambda', () => ({ handler: mocks.rooms }));
vi.mock('../modules/composer/lambdaRouter', () => ({ handleComposerEvent: mocks.composer }));
import { handler } from './lambdaEntry';
const ok = (message: string) => ({ statusCode: 200, headers: {}, body: JSON.stringify({ message }) });
const event = (method: string, path: string, userId: unknown = 'verified-user'): HttpApiEvent => ({ rawPath: path, requestContext: { http: { method }, authorizer: { jwt: { claims: { sub: userId } } } } });

describe('shared Lambda routing', () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.rooms.mockResolvedValue(ok('rooms')); mocks.composer.mockResolvedValue(null); });
  it('rejects requests with no verified user, including dev-header-only requests', async () => {
    const unauthenticated = event('POST', '/rooms', '');
    unauthenticated.headers = { 'x-dev-user-id': 'attacker' };
    expect((await handler(unauthenticated)).statusCode).toBe(401);
    expect(mocks.rooms).not.toHaveBeenCalled(); expect(mocks.composer).not.toHaveBeenCalled();
  });
  it.each([['POST', '/rooms'], ['POST', '/join'], ['GET', '/rooms/r/status'], ['PUT', '/rooms/r/me/wishlist'], ['POST', '/rooms/r/members/u/drop']])('routes %s %s to rooms', async (method, path) => {
    const request = event(method, path); expect(await handler(request)).toEqual(ok('rooms')); expect(mocks.rooms).toHaveBeenCalledWith(request); expect(mocks.composer).not.toHaveBeenCalled();
  });
  it.each([['GET', '/rooms/r/me/draft'], ['PUT', '/rooms/r/me/draft'], ['POST', '/rooms/r/me/upload'], ['POST', '/rooms/r/me/seal']])('routes %s %s to composer without dev override', async (method, path) => {
    mocks.composer.mockResolvedValue(ok('composer')); const request = event(method, path);
    expect(await handler(request)).toEqual(ok('composer')); expect(mocks.composer).toHaveBeenCalledWith(request); expect(mocks.rooms).not.toHaveBeenCalled();
  });
  it('does not pretend that matching or reveal routes are integrated', async () => {
    expect((await handler(event('POST', '/rooms/r/draw'))).statusCode).toBe(404);
    expect((await handler(event('GET', '/rooms/r/me/gift'))).statusCode).toBe(404);
  });
  it('returns a generic error without leaking private details', async () => {
    mocks.composer.mockRejectedValue(new Error('private letter'));
    const response = await handler(event('GET', '/rooms/r/me/draft'));
    expect(response.statusCode).toBe(500); expect(response.body).not.toContain('private letter');
  });
});
