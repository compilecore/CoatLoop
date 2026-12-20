import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWishlistApi } from './wishlistApi';

afterEach(() => vi.unstubAllGlobals());

describe('wishlist API', () => {
  it('sends the signed-in user’s token and wishlist, with no caller ID in the body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ wishlist: ['Tea'] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const api = createWishlistApi('https://api.example/', 'room 1', async () => 'verified-token');
    await expect(api.save(['Tea'])).resolves.toEqual({ wishlist: ['Tea'] });
    expect(fetchMock).toHaveBeenCalledWith('https://api.example/rooms/room%201/me/wishlist', expect.objectContaining({
      method: 'PUT', headers: { Authorization: 'Bearer verified-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ wishlist: ['Tea'] }),
    }));
  });
  it('requires authentication before fetching room details', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    const api = createWishlistApi('https://api.example', 'room-1', async () => null);
    await expect(api.status()).rejects.toThrow('Please sign in'); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('shows a conflict message from the server when a draw starts first', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Wishlists can only be edited in the lobby.' }), { status: 409 })));
    const api = createWishlistApi('https://api.example', 'room-1', async () => 'token');
    await expect(api.save(['Tea'])).rejects.toThrow('Wishlists can only be edited in the lobby.');
  });
});
