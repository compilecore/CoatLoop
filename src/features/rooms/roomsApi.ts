import { getSessionToken } from '../composer/composerApi';
import type { WishlistStatus } from './wishlistApi';

export interface RoomStatus extends WishlistStatus {
  room: WishlistStatus['room'] & { budget: number; revealAt: string; inviteExpiresAt: string; inviteCode?: string };
}
export interface CreateRoomInput { roomName: string; displayName: string; budget: number; revealAt: string; inviteExpiresAt: string; wishlist: string[] }

async function request<T>(path: string, method: 'GET' | 'POST', body?: object): Promise<T> {
  const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
  if (!base) throw new Error('API address is missing. Set VITE_API_BASE_URL in .env.local.');
  const token = await getSessionToken();
  if (!token) throw new Error('Please sign in again to continue.');
  const response = await fetch(base + path, { method, cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const result = data && typeof data === 'object' ? data as { message?: unknown } : null;
    throw new Error(typeof result?.message === 'string' ? result.message : `Could not complete the request (${response.status}).`);
  }
  if (!data || typeof data !== 'object') throw new Error('Invalid response from the server.');
  return data as T;
}
export const roomsApi = {
  create: (body: CreateRoomInput) => request<{ roomId: string; inviteCode: string }>('/rooms', 'POST', body),
  join: (body: { code: string; displayName: string; wishlist: string[] }) => request<{ roomId: string }>('/join', 'POST', body),
  status: (roomId: string) => request<RoomStatus>(`/rooms/${encodeURIComponent(roomId)}/status`, 'GET'),
  remove: (roomId: string, memberId: string) => request<{ message: string }>(`/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(memberId)}/drop`, 'POST'),
};
