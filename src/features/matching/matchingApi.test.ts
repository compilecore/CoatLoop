import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchingApi } from './matchingApi';

const api = matchingApi('https://example.test/', 'room 1', async () => 'test-token');
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('matching client', () => {
  it('never sends an anonymous request', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    await expect(
      matchingApi('https://example.test', 'abc', async () => null).mine()
    ).rejects.toMatchObject({ status: 401 });
    expect(send).not.toHaveBeenCalled();
  });

  it('reads room status including budget, revealAt, and member wishlistReady flags', async () => {
    const statusPayload = {
      room: {
        roomId: 'room 1',
        roomName: 'Hostel Santa',
        hostId: 'u1',
        phase: 'LOBBY',
        budget: 500,
        revealAt: '2026-12-25T18:00:00.000Z',
        version: 2,
      },
      me: {
        userId: 'u1',
        displayName: 'Rahini',
        status: 'ACTIVE',
        wishlist: ['Books'],
      },
      members: [
        { userId: 'u1', displayName: 'Rahini', status: 'ACTIVE', wishlistReady: true },
        { userId: 'u2', displayName: 'Meera', status: 'ACTIVE', wishlistReady: false },
      ],
    };
    const send = vi.fn(async () => Response.json(statusPayload));
    vi.stubGlobal('fetch', send);

    const status = await api.status();
    expect(status.room.budget).toBe(500);
    expect(status.room.revealAt).toBe('2026-12-25T18:00:00.000Z');
    expect(status.members[0].wishlistReady).toBe(true);
    expect(status.members[1].wishlistReady).toBe(false);
  });

  it('15. maps only the caller’s recipient fields for both string and array wishlists', async () => {
    const send = vi.fn(async () =>
      Response.json({
        assignmentId: 'a',
        recipient: { displayName: 'Sam', wishlist: 'Books, Coffee' },
        reassigned: true,
        unrelated: 'discard',
      })
    );
    vi.stubGlobal('fetch', send);
    expect(await api.mine()).toEqual({
      assignmentId: 'a',
      recipientName: 'Sam',
      recipientWishlist: 'Books, Coffee',
      reassigned: true,
    });
    expect(send).toHaveBeenCalledWith(
      'https://example.test/rooms/room%201/me/draw',
      expect.objectContaining({
        headers: { Authorization: 'Bearer test-token' },
        method: 'GET',
      })
    );
  });

  it('starts the host draw without user, role, or exclusion overrides', async () => {
    const send = vi.fn(async () => Response.json({ success: true }));
    vi.stubGlobal('fetch', send);
    expect('save' in api).toBe(false);
    await api.draw();
    expect(send).toHaveBeenCalledWith(
      expect.stringMatching(/\/draw$/),
      expect.objectContaining({ method: 'POST', body: undefined })
    );
  });

  it('16. surfaces WISHLISTS_PENDING with the safe backend message', async () => {
    const send = vi.fn(async () =>
      Response.json(
        {
          success: false,
          code: 'WISHLISTS_PENDING',
          message: 'Waiting for 2 participants to complete their wishlists.',
          readyCount: 3,
          totalCount: 5,
          pendingCount: 2,
        },
        { status: 409 }
      )
    );
    vi.stubGlobal('fetch', send);
    await expect(api.draw()).rejects.toMatchObject({
      status: 409,
      code: 'WISHLISTS_PENDING',
      message: 'Waiting for 2 participants to complete their wishlists.',
    });
  });

  it('17. sends the room version and surfaces consent without retrying', async () => {
    const send = vi.fn(async () =>
      Response.json({ code: 'SEALED_CONSENT_REQUIRED' }, { status: 409 })
    );
    vi.stubGlobal('fetch', send);
    await expect(api.repair('u', 7)).rejects.toMatchObject({
      status: 409,
      code: 'SEALED_CONSENT_REQUIRED',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.stringMatching(/\/repair$/),
      expect.objectContaining({ body: '{"droppedUserId":"u","expectedVersion":7}' })
    );
  });
});
