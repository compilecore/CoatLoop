import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ token: vi.fn() }));
vi.mock('../composer/composerApi', () => ({ getSessionToken: mocks.token }));
import { roomsApi } from './roomsApi';

beforeEach(() => { vi.stubEnv('VITE_API_BASE_URL', 'https://api.example/'); mocks.token.mockResolvedValue('id-token'); });
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('authenticated rooms API', () => {
  it('sends the token when joining and does not send an asserted caller ID', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ roomId: 'r1' }) });
    vi.stubGlobal('fetch', request);
    await roomsApi.join({ code: 'abc', displayName: 'Friend', wishlist: [] });
    expect(request).toHaveBeenCalledWith('https://api.example/join', expect.objectContaining({ method: 'POST', headers: { Authorization: 'Bearer id-token', 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'abc', displayName: 'Friend', wishlist: [] }) }));
  });
  it('refuses to call the API when no token exists', async () => {
    const request = vi.fn(); vi.stubGlobal('fetch', request); mocks.token.mockResolvedValue(null);
    await expect(roomsApi.status('room-1')).rejects.toThrow('Please sign in'); expect(request).not.toHaveBeenCalled();
  });
  it('encodes room/member path segments for removal', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ message: 'removed' }) }); vi.stubGlobal('fetch', request);
    await roomsApi.remove('room one', 'member/two');
    expect(request).toHaveBeenCalledWith('https://api.example/rooms/room%20one/members/member%2Ftwo/drop', expect.objectContaining({ method: 'POST' }));
  });
});
