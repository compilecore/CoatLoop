import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchingApi } from './matchingApi';

const api = matchingApi('https://example.test/', 'room 1', async () => 'test-token');
afterEach(() => { vi.unstubAllGlobals(); });

describe('matching client', () => {
  it('never sends an anonymous request', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    await expect(matchingApi('https://example.test', 'abc', async () => null).mine()).rejects.toMatchObject({status: 401});
    expect(send).not.toHaveBeenCalled();
  });
  it('maps only the caller’s recipient fields', async () => {
    const send = vi.fn(async () => Response.json({ assignmentId: 'a', recipient: {displayName: 'Sam', wishlist: null}, reassigned: true, unrelated: 'discard' }));
    vi.stubGlobal('fetch', send);
    expect(await api.mine()).toEqual({assignmentId: 'a', recipientName: 'Sam', recipientWishlist: null, reassigned: true});
    expect(send).toHaveBeenCalledWith('https://example.test/rooms/room%201/me/draw', expect.objectContaining({
      headers: { Authorization: 'Bearer test-token' }, method: 'GET',
    }));
  });
  it('starts the host draw without user, role, or exclusion overrides', async () => {
    const send = vi.fn(async () => Response.json({success: true}));
    vi.stubGlobal('fetch', send);
    expect('save' in api).toBe(false);
    await api.draw();
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/draw$/), expect.objectContaining({method:'POST', body:undefined}));
  });
  it('surfaces WISHLISTS_PENDING with the safe backend message', async () => {
    const send = vi.fn(async () => Response.json({
      success: false,
      code: 'WISHLISTS_PENDING',
      message: 'Waiting for 2 participants to complete their wishlists.',
      readyCount: 3,
      totalCount: 5,
      pendingCount: 2,
    }, { status: 409 }));
    vi.stubGlobal('fetch', send);
    await expect(api.draw()).rejects.toMatchObject({
      status: 409,
      code: 'WISHLISTS_PENDING',
      message: 'Waiting for 2 participants to complete their wishlists.',
    });
  });
  it('sends the room version and surfaces consent without retrying', async () => {
    const send = vi.fn(async () => Response.json({code:'SEALED_CONSENT_REQUIRED'}, { status:409 }));
    vi.stubGlobal('fetch', send);
    await expect(api.repair('u', 7)).rejects.toMatchObject({status:409, code:'SEALED_CONSENT_REQUIRED'});
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/repair$/), expect.objectContaining({body:'{"droppedUserId":"u","expectedVersion":7}'}));
  });
});
