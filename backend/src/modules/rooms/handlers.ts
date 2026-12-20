import { randomBytes, randomUUID } from 'node:crypto';
import type { ApiResult, Member, Room, RoomsDeps } from './types';

const result = (statusCode: number, body: Record<string, unknown>): ApiResult => ({ statusCode, body });
const fail = (statusCode: number, message: string): ApiResult => result(statusCode, { message });
const clock = (deps: RoomsDeps) => (deps.now ?? (() => new Date()))();
const str = (x: unknown, max: number): string | null => typeof x === 'string' && x.trim().length > 0 && x.trim().length <= max ? x.trim() : null;
const date = (x: unknown): string | null => typeof x === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(x) && Number.isFinite(Date.parse(x)) ? new Date(x).toISOString() : null;
function wishlist(x: unknown): string[] | null {
  if (!Array.isArray(x) || x.length > 20) return null;
  const values = x.map(v => str(v, 200));
  return values.every((v): v is string => v !== null) ? values : null;
}
/** Same readiness rule as matching's normalizeWishlist: at least one non-blank item. */
function wishlistReady(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(item => typeof item === 'string' && item.trim().length > 0);
  return typeof value === 'string' && value.trim().length > 0; // legacy records
}
const pk = (roomId: string) => `ROOM#${roomId}`;
const member = (roomId: string, userId: string, displayName: string, wish: string[]): Member => ({ PK: pk(roomId), SK: `MEMBER#${userId}`, userId, displayName, wishlist: wish, status: 'ACTIVE' });

export async function createRoom(input: { userId: string; body: Record<string, unknown> }, deps: RoomsDeps): Promise<ApiResult> {
  const { body, userId } = input;
  const name = str(body.roomName, 80), displayName = str(body.displayName, 60);
  const revealAt = date(body.revealAt), inviteExpiresAt = date(body.inviteExpiresAt);
  const budget = body.budget;
  const wish = wishlist(body.wishlist ?? []);
  const now = clock(deps);
  if (!name || !displayName || !revealAt || !inviteExpiresAt || !wish || typeof budget !== 'number' || !Number.isSafeInteger(budget) || budget < 0 || budget > 10000000 || Date.parse(revealAt) <= now.getTime() || Date.parse(inviteExpiresAt) <= now.getTime() || Date.parse(inviteExpiresAt) > Date.parse(revealAt)) return fail(400, 'Enter a room name, display name, non-negative whole-rupee budget and future dates. The invite must expire no later than the reveal.');
  for (let i = 0; i < 3; i++) {
    const roomId = (deps.id ?? randomUUID)();
    const inviteCode = (deps.inviteCode ?? (() => randomBytes(9).toString('base64url')))();
    const room: Room = { PK: pk(roomId), SK: 'META', roomId, roomName: name, hostId: userId, phase: 'LOBBY', budget, revealAt, inviteCode, inviteExpiresAt, memberCount: 1, version: 1, createdAt: now.toISOString() };
    const ok = await deps.repo.createRoom(room, member(roomId, userId, displayName, wish), { PK: `INVITE#${inviteCode}`, SK: 'LOOKUP', roomId, expiresAt: inviteExpiresAt });
    if (ok) return result(201, { roomId, inviteCode });
  }
  return fail(409, 'Could not create a unique invite. Please try again.');
}

export async function joinRoom(input: { userId: string; body: Record<string, unknown> }, deps: RoomsDeps): Promise<ApiResult> {
  const code = str(input.body.code, 64), displayName = str(input.body.displayName, 60), wish = wishlist(input.body.wishlist ?? []);
  if (!code || !/^[A-Za-z0-9_-]+$/.test(code) || !displayName || !wish) return fail(400, 'Enter a valid invite, display name and wishlist.');
  const invite = await deps.repo.getInvite(code);
  if (!invite || Date.parse(invite.expiresAt) <= clock(deps).getTime()) return fail(400, 'This invitation is invalid or has expired.');
  const room = await deps.repo.getRoom(invite.roomId);
  if (!room) return fail(400, 'This invitation is invalid or has expired.');
  if (await deps.repo.getMember(room.roomId, input.userId)) return fail(409, 'You have already joined this room.');
  if (room.phase !== 'LOBBY' || room.memberCount >= 12) return fail(409, room.memberCount >= 12 ? 'This room is full.' : 'This room is no longer accepting members.');
  const ok = await deps.repo.joinRoom(room, member(room.roomId, input.userId, displayName, wish), clock(deps).toISOString());
  if (!ok) return fail(409, 'The room changed, the invite expired, or you already joined. Please try again.');
  return result(201, { roomId: room.roomId });
}

export async function getStatus(input: { roomId: string; userId: string }, deps: RoomsDeps): Promise<ApiResult> {
  const me = await deps.repo.getMember(input.roomId, input.userId);
  if (!me || me.status !== 'ACTIVE') return fail(403, 'You are not an active member of this room.');
  const room = await deps.repo.getRoom(input.roomId);
  if (!room) return fail(404, 'Room not found.');
  const [members, progress] = await Promise.all([deps.repo.listMembers(input.roomId), deps.repo.getProgress(input.roomId)]);
  return result(200, { room: { roomId: room.roomId, roomName: room.roomName, hostId: room.hostId, phase: room.phase, revealAt: room.revealAt, budget: room.budget, version: room.version, inviteExpiresAt: room.inviteExpiresAt, ...(input.userId === room.hostId && room.phase === 'LOBBY' ? { inviteCode: room.inviteCode } : {}) }, me: { userId: me.userId, displayName: me.displayName, wishlist: me.wishlist, status: me.status }, members: members.map(m => ({ userId: m.userId, displayName: m.displayName, status: m.status, wishlistReady: wishlistReady(m.wishlist) })), progress, serverTime: clock(deps).toISOString() });
}

export async function saveWishlist(input: { roomId: string; userId: string; body: Record<string, unknown> }, deps: RoomsDeps): Promise<ApiResult> {
  const wish = wishlist(input.body.wishlist);
  if (!wish) return fail(400, 'Enter up to 20 wishlist items, each up to 200 characters.');
  const me = await deps.repo.getMember(input.roomId, input.userId);
  if (!me || me.status !== 'ACTIVE') return fail(403, 'You are not an active member of this room.');
  const room = await deps.repo.getRoom(input.roomId);
  if (!room || room.phase !== 'LOBBY') return fail(409, 'Wishlists can only be edited in the lobby.');
  const ok = await deps.repo.saveWishlist(input.roomId, input.userId, wish);
  if (ok) return result(200, { wishlist: wish });
  // The transaction may have raced with a draw or a membership change.
  const current = await deps.repo.getMember(input.roomId, input.userId);
  if (!current || current.status !== 'ACTIVE') return fail(403, 'You are not an active member of this room.');
  return fail(409, 'The room changed. Refresh and try again.');
}

export async function dropLobbyMember(input: { roomId: string; userId: string; memberId: string }, deps: RoomsDeps): Promise<ApiResult> {
  const room = await deps.repo.getRoom(input.roomId);
  if (!room || room.hostId !== input.userId) return fail(403, 'Only the host can remove a member.');
  if (input.memberId === input.userId) return fail(400, 'The host cannot remove themselves.');
  if (room.phase !== 'LOBBY') return fail(409, 'After the draw, use the matching repair flow.');
  const ok = await deps.repo.dropLobbyMember(input.roomId, input.userId, input.memberId);
  return ok ? result(200, { message: 'Member removed.' }) : fail(409, 'Room or membership changed. Refresh and try again.');
}
