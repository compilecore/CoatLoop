// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoomLobby } from './RoomsPage';

const mocks = vi.hoisted(() => ({ status: vi.fn(), remove: vi.fn(), token: vi.fn() }));
vi.mock('./roomsApi', () => ({ roomsApi: { status: mocks.status, remove: mocks.remove } }));
vi.mock('../composer/composerApi', () => ({ getSessionToken: mocks.token }));

function room(userId: string, phase: 'LOBBY' | 'DRAWN' = 'LOBBY') {
  return {
    room: { roomId: 'r1', roomName: 'Friends', hostId: 'host', phase, budget: 0, revealAt: '2027-01-01T00:00:00.000Z', inviteExpiresAt: '2026-12-30T00:00:00.000Z', version: 1, ...(userId === 'host' ? { inviteCode: 'test-invite' } : {}) },
    me: { userId, displayName: userId, status: 'ACTIVE', wishlist: [] },
    members: [{ userId: 'host', displayName: 'Host', status: 'ACTIVE', wishlistReady: false }, { userId: 'friend', displayName: 'Friend', status: 'ACTIVE', wishlistReady: false }],
  };
}
beforeEach(() => { vi.stubEnv('VITE_API_BASE_URL', 'https://api.example'); mocks.token.mockResolvedValue('signed-token'); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('room wishlist for both host and participant', () => {
  it.each(['host', 'friend'])('%s can submit their own wishlist', async userId => {
    const status = room(userId); mocks.status.mockResolvedValue(status);
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => ({ ok: true, status: 200, json: async () => init.method === 'PUT' ? { wishlist: ['Chocolate'] } : status }));
    vi.stubGlobal('fetch', fetchMock);
    render(<RoomLobby roomId="r1" />);
    const editor = await screen.findByLabelText('One wish per line');
    fireEvent.change(editor, { target: { value: 'Chocolate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save wishlist' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('https://api.example/rooms/r1/me/wishlist', expect.objectContaining({
      method: 'PUT', headers: { Authorization: 'Bearer signed-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ wishlist: ['Chocolate'] }),
    })));
    expect(await screen.findByText('Wishlist saved! You’re ready for the draw.')).toBeTruthy();
  });
  it('hides the save control and makes the editor read-only once drawn', async () => {
    const status = room('host', 'DRAWN'); mocks.status.mockResolvedValue(status);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => status }));
    render(<RoomLobby roomId="r1" />);
    expect((await screen.findByLabelText('One wish per line') as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save wishlist' })).toBeNull();
  });
  it('shows host-only remove controls without exposing other wishlists', async () => {
    const status = room('friend'); mocks.status.mockResolvedValue(status);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => status }));
    render(<RoomLobby roomId="r1" />); await screen.findByLabelText('One wish per line');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByText('Invite your friends')).toBeNull();
  });
});
