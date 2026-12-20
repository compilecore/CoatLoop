import type { MatchingCurrentMember, MatchingMember, MatchingRoomInfo } from './types';

export interface Status {
  room: MatchingRoomInfo;
  me: MatchingCurrentMember;
  members: MatchingMember[];
  progress?: {
    sealed: number;
    opened: number;
  };
  serverTime?: string;
}

interface Draw {
  assignmentId: string;
  recipient: { displayName: string; wishlist: string | readonly string[] | null };
  reassigned: boolean;
}

export class MatchingError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function matchingApi(base: string, roomId: string, token: () => Promise<string | null>) {
  async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
    if (!base || !roomId) throw new Error('Missing API address or room ID.');
    const jwt = await token();
    if (!jwt) throw new MatchingError(401, 'SIGN_IN', 'Sign in before opening this room.');
    const url = base.replace(/\/+$/, '') + '/rooms/' + encodeURIComponent(roomId) + '/' + path;
    const response = await fetch(url, {
      method, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + jwt, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const code = data?.code ?? 'REQUEST_FAILED';
      throw new MatchingError(response.status, code,
        code === 'SEALED_CONSENT_REQUIRED' ? 'A sealed gift needs its author’s consent. No assignments changed.'
        : code === 'WISHLISTS_PENDING' ? (data?.message || 'Waiting for participants to complete their wishlists.')
        : response.status === 401 ? 'Your session expired. Sign in again.'
        : response.status >= 500 ? 'The server could not complete the request. Refresh to check the room.'
        : data?.message || 'Could not complete the request. Refresh the room.');
    }
    if (!data || typeof data !== 'object') throw new Error('Invalid response from the room API.');
    return data;
  }
  return {
    status: () => request<Status>('status'),
    draw: () => request('draw', 'POST'),
    mine: async () => {
      const d = await request<Draw>('me/draw');
      return {
        assignmentId: d.assignmentId,
        recipientName: d.recipient.displayName,
        recipientWishlist: d.recipient.wishlist ?? null,
        reassigned: Boolean(d.reassigned),
      };
    },
    repair: (droppedUserId: string, expectedVersion: number) =>
      request<{ preservedCount: number; changedCount: number }>('repair', 'POST', { droppedUserId, expectedVersion }),
  };
}
