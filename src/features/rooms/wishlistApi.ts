/** Only the caller's wishlist is returned in `me`; members contain readiness, never wishlist text. */
export interface WishlistStatus {
  room: { roomId: string; roomName: string; hostId: string; phase: 'LOBBY' | 'DRAWN' | 'REVEALED'; version: number };
  me: { userId: string; displayName: string; wishlist: string[] | string | null; status: 'ACTIVE' | 'DROPPED' };
  members: Array<{ userId: string; displayName: string; status: 'ACTIVE' | 'DROPPED'; wishlistReady: boolean }>;
}
export class WishlistError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function createWishlistApi(base: string, roomId: string, getToken: () => Promise<string | null>) {
  async function request<T>(path: string, method: 'GET' | 'PUT', body?: unknown): Promise<T> {
    if (!base || !roomId) throw new Error('The room or API address is missing.');
    const token = await getToken();
    if (!token) throw new Error('Please sign in to open your wishlist.');
    const response = await fetch(`${base.replace(/\/+$/, '')}/rooms/${encodeURIComponent(roomId)}/${path}`, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const info = data && typeof data === 'object' ? data as { message?: unknown } : null;
      throw new WishlistError(response.status, typeof info?.message === 'string' ? info.message : 'Could not update your wishlist.');
    }
    if (!data || typeof data !== 'object') throw new Error('Invalid response from the room.');
    return data as T;
  }
  return {
    status: () => request<WishlistStatus>('status', 'GET'),
    save: (wishlist: string[]) => request<{ wishlist: string[] }>('me/wishlist', 'PUT', { wishlist }),
  };
}
