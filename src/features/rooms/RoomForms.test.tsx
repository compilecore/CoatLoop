// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CreateRoomPage, JoinRoomPage } from './RoomsPage';

const mocks = vi.hoisted(() => ({ create: vi.fn(), join: vi.fn() }));
vi.mock('./roomsApi', () => ({ roomsApi: { create: mocks.create, join: mocks.join } }));
vi.mock('./WishlistPanel', () => ({ WishlistPanel: () => null }));
const user = { userId: 'verified-user', email: 'friend@example.com', displayName: 'Friend' };
beforeEach(() => { localStorage.clear(); mocks.create.mockResolvedValue({ roomId: 'room-1', inviteCode: 'code' }); mocks.join.mockResolvedValue({ roomId: 'room-2' }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('room creation and invitations', () => {
  it('creates a room with local dates converted to UTC and no browser-supplied user ID', async () => {
    const navigate = vi.fn(); render(<CreateRoomPage user={user} onEnterRoom={navigate} />);
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Our exchange' } });
    fireEvent.change(screen.getByLabelText('Reveal date and time'), { target: { value: '2099-12-25T18:00' } });
    fireEvent.change(screen.getByLabelText('Invite expires at'), { target: { value: '2099-12-24T18:00' } });
    fireEvent.change(screen.getByLabelText('Your wishlist (optional for now; one wish per line)'), { target: { value: 'Tea\nA note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ roomName: 'Our exchange', displayName: 'Friend', budget: 0, revealAt: new Date('2099-12-25T18:00').toISOString(), inviteExpiresAt: new Date('2099-12-24T18:00').toISOString(), wishlist: ['Tea', 'A note'] }));
    expect(navigate).toHaveBeenCalledWith('room-1');
  });
  it('joins using the invite and caller display name without sending a caller ID', async () => {
    const navigate = vi.fn(); render(<JoinRoomPage user={user} code="invite-code" onEnterRoom={navigate} />);
    fireEvent.change(screen.getByLabelText('Wishlist (optional for now; one wish per line)'), { target: { value: 'Chocolate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    await waitFor(() => expect(mocks.join).toHaveBeenCalledWith({ code: 'invite-code', displayName: 'Friend', wishlist: ['Chocolate'] }));
    expect(navigate).toHaveBeenCalledWith('room-2');
  });
  it('rejects an expiry later than reveal without calling the API', async () => {
    render(<CreateRoomPage user={user} onEnterRoom={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Our exchange' } });
    fireEvent.change(screen.getByLabelText('Reveal date and time'), { target: { value: '2099-12-24T18:00' } });
    fireEvent.change(screen.getByLabelText('Invite expires at'), { target: { value: '2099-12-25T18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
    expect((await screen.findByRole('alert')).textContent).toContain('The invite must expire by the reveal.');
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('remembers the last room separately for each signed-in account', () => {
    localStorage.setItem('memory-exchange:last-room:verified-user', 'room-1');
    const navigate = vi.fn(); const view = render(<CreateRoomPage user={user} onEnterRoom={navigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open your last room' }));
    expect(navigate).toHaveBeenCalledWith('room-1');
    view.rerender(<CreateRoomPage user={{ ...user, userId: 'other-user' }} onEnterRoom={navigate} />);
    expect(screen.queryByRole('button', { name: 'Open your last room' })).toBeNull();
  });
});
