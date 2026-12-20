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
  it('sends exclusions and the host draw without user or role overrides', async () => {
    const send = vi.fn(async () => Response.json({success: true}));
    vi.stubGlobal('fetch', send);
    await api.save(['u']);
    await api.draw();
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/me\/exclusions$/), expect.objectContaining({method:'PUT', body:'{"excludedUserIds":["u"]}'}));
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/draw$/), expect.objectContaining({method:'POST', body:undefined}));
  });
  it('sends the room version and surfaces consent without retrying', async () => {
    const send = vi.fn(async () => Response.json({code:'SEALED_CONSENT_REQUIRED'}, { status:409 }));
    vi.stubGlobal('fetch', send);
    await expect(api.repair('u', 7)).rejects.toMatchObject({status:409, code:'SEALED_CONSENT_REQUIRED'});
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/repair$/), expect.objectContaining({body:'{"droppedUserId":"u","expectedVersion":7}'}));
  });
});
