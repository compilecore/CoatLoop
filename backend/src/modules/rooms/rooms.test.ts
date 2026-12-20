import { describe, expect, it, vi } from 'vitest';
import { TransactWriteCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createRoom, dropLobbyMember, getStatus, joinRoom, saveWishlist } from './handlers';
import { createDynamoRoomsRepository } from './dynamoRepository';
import { isWishlistReady } from '../matching/repositories/dynamoMappers';
import type { Invite, Member, Room, RoomsRepository } from './types';

class MemoryRepo implements RoomsRepository {
  room: Room | null = null; invite: Invite | null = null; members: Member[] = [];
  async createRoom(room: Room, host: Member, invite: Invite) { this.room = room; this.invite = invite; this.members.push(host); return true; }
  async getInvite(code: string) { return this.invite?.PK === `INVITE#${code}` ? this.invite : null; }
  async getRoom(id: string) { return this.room?.roomId === id ? this.room : null; }
  async getMember(id: string, user: string) { return this.members.find(m => m.PK === `ROOM#${id}` && m.userId === user) ?? null; }
  async listMembers(id: string) { return this.members.filter(m => m.PK === `ROOM#${id}`); }
  async getProgress(_id: string) { return { sealed: 0, opened: 0 }; }
  async joinRoom(room: Room, member: Member, now: string) { if (!this.room || this.room.phase !== 'LOBBY' || this.room.memberCount >= 12 || this.room.inviteExpiresAt <= now || this.members.some(m => m.userId === member.userId)) return false; this.members.push(member); room.memberCount++; room.version++; return true; }
  async saveWishlist(room: string, user: string, wishlist: string[]) { const m = await this.getMember(room, user); if (!m || m.status !== 'ACTIVE' || !this.room || this.room.phase !== 'LOBBY') return false; m.wishlist = wishlist; this.room.version++; return true; }
  async dropLobbyMember(_room: string, host: string, target: string) { const member = this.members.find(x => x.userId === target && x.status === 'ACTIVE'); if (!member || !this.room || this.room.phase !== 'LOBBY' || this.room.hostId !== host) return false; member.status = 'DROPPED'; this.room.memberCount--; return true; }
}
function setup() { const repo = new MemoryRepo(); return { repo, now: () => new Date('2026-12-19T12:00:00.000Z'), id: () => 'room-1', inviteCode: () => 'ABC123' }; }
const valid = { roomName: 'Friends', displayName: 'Host', budget: 0, revealAt: '2026-12-25T12:00:00.000Z', inviteExpiresAt: '2026-12-24T12:00:00.000Z' };
describe('rooms', () => {
  it('creates a room and makes the verified caller its host and first member', async () => { const deps = setup(); expect((await createRoom({ userId: 'real-host', body: { ...valid, userId: 'imposter' } }, deps)).statusCode).toBe(201); expect(deps.repo.room?.hostId).toBe('real-host'); expect(deps.repo.members[0].userId).toBe('real-host'); });
  it('rejects invalid and expired invitations, duplicates and closed rooms', async () => { const d = setup(); await createRoom({ userId: 'host', body: valid }, d); const join = (code: string, userId = 'friend') => joinRoom({ userId, body: { code, displayName: 'Friend' } }, d); expect((await join('wrong')).statusCode).toBe(400); expect((await join('ABC123')).statusCode).toBe(201); expect((await join('ABC123')).statusCode).toBe(409); d.repo.room!.phase = 'DRAWN'; expect((await join('ABC123', 'another')).statusCode).toBe(409); d.repo.invite!.expiresAt = '2026-12-18T00:00:00.000Z'; expect((await join('ABC123', 'other')).statusCode).toBe(400); });
  it('never sends another member wishlist or an invite code to a non-host', async () => { const d = setup(); await createRoom({ userId: 'host', body: { ...valid, wishlist: ['secret'] } }, d); await joinRoom({ userId: 'friend', body: { code: 'ABC123', displayName: 'Friend', wishlist: ['tea'] } }, d); const response = await getStatus({ roomId: 'room-1', userId: 'friend' }, d); expect(response.statusCode).toBe(200); expect(JSON.stringify(response.body)).not.toContain('secret'); expect(JSON.stringify(response.body)).not.toContain('ABC123'); expect(JSON.stringify(response.body)).toContain('tea'); expect((await getStatus({ roomId: 'room-1', userId: 'outsider' }, d)).statusCode).toBe(403); });
  it('updates only the authenticated caller wishlist and rejects outsiders', async () => { const d = setup(); await createRoom({ userId: 'host', body: valid }, d); await joinRoom({ userId: 'friend', body: { code: 'ABC123', displayName: 'Friend' } }, d); await saveWishlist({ roomId: 'room-1', userId: 'friend', body: { userId: 'host', wishlist: ['tea'] } }, d); expect(d.repo.members[0].wishlist).toEqual([]); expect(d.repo.members[1].wishlist).toEqual(['tea']); expect((await saveWishlist({ roomId: 'room-1', userId: 'outsider', body: { wishlist: ['oops'] } }, d)).statusCode).toBe(403); });
  it('enforces the 12-person room limit and host-only lobby removal', async () => { const d = setup(); await createRoom({ userId: 'host', body: valid }, d); for (let i = 0; i < 11; i++) expect((await joinRoom({ userId: `friend${i}`, body: { code: 'ABC123', displayName: 'Friend' } }, d)).statusCode).toBe(201); expect((await joinRoom({ userId: 'extra', body: { code: 'ABC123', displayName: 'Extra' } }, d)).statusCode).toBe(409); expect((await dropLobbyMember({ roomId: 'room-1', userId: 'friend1', memberId: 'friend0' }, d)).statusCode).toBe(403); expect((await dropLobbyMember({ roomId: 'room-1', userId: 'host', memberId: 'friend0' }, d)).statusCode).toBe(200); expect((await getStatus({ roomId: 'room-1', userId: 'friend0' }, d)).statusCode).toBe(403); });
  it('validates dates, budgets and wishlist sizes', async () => { const d = setup(); expect((await createRoom({ userId: 'host', body: { ...valid, budget: -1 } }, d)).statusCode).toBe(400); expect((await createRoom({ userId: 'host', body: { ...valid, inviteExpiresAt: '2026-12-26T12:00:00.000Z' } }, d)).statusCode).toBe(400); await createRoom({ userId: 'host', body: valid }, d); expect((await saveWishlist({ roomId: 'room-1', userId: 'host', body: { wishlist: Array(21).fill('a') } }, d)).statusCode).toBe(400); });
  it('allows host and member to save during the lobby and advances the room version', async () => {
    const d = setup(); await createRoom({ userId: 'host', body: valid }, d);
    await joinRoom({ userId: 'friend', body: { code: 'ABC123', displayName: 'Friend' } }, d);
    const before = d.repo.room!.version;
    expect((await saveWishlist({ roomId: 'room-1', userId: 'host', body: { wishlist: ['  tea '] } }, d)).statusCode).toBe(200);
    expect(d.repo.room!.version).toBe(before + 1);
    expect((await saveWishlist({ roomId: 'room-1', userId: 'friend', body: { wishlist: ['book'] } }, d)).statusCode).toBe(200);
    expect(d.repo.room!.version).toBe(before + 2);
  });
  it.each(['DRAWN', 'REVEALED'] as const)('rejects wishlist edits in %s with 409', async phase => {
    const d = setup(); await createRoom({ userId: 'host', body: valid }, d); d.repo.room!.phase = phase;
    const version = d.repo.room!.version;
    expect((await saveWishlist({ roomId: 'room-1', userId: 'host', body: { wishlist: ['tea'] } }, d)).statusCode).toBe(409);
    expect(d.repo.room!.version).toBe(version); expect(d.repo.members[0].wishlist).toEqual([]);
  });
  it('returns 409 when the draw wins the race with a wishlist transaction', async () => {
    const d = setup(); await createRoom({ userId: 'host', body: valid }, d);
    vi.spyOn(d.repo, 'saveWishlist').mockImplementationOnce(async () => { d.repo.room!.phase = 'DRAWN'; return false; });
    expect((await saveWishlist({ roomId: 'room-1', userId: 'host', body: { wishlist: ['tea'] } }, d)).statusCode).toBe(409);
    expect(d.repo.members[0].wishlist).toEqual([]);
  });
  it('exposes only readiness for other members; empty or whitespace-only means not ready', async () => {
    const d = setup(); await createRoom({ userId: 'host', body: { ...valid, wishlist: ['host secret'] } }, d);
    await joinRoom({ userId: 'friend', body: { code: 'ABC123', displayName: 'Friend' } }, d);
    let response = await getStatus({ roomId: 'room-1', userId: 'friend' }, d);
    expect(response.body.members).toEqual([
      { userId: 'host', displayName: 'Host', status: 'ACTIVE', wishlistReady: true },
      { userId: 'friend', displayName: 'Friend', status: 'ACTIVE', wishlistReady: false },
    ]);
    expect(JSON.stringify(response.body)).not.toContain('host secret');
    d.repo.members[0].wishlist = [' ', ''] as string[];
    response = await getStatus({ roomId: 'room-1', userId: 'friend' }, d);
    expect((response.body.members as Array<{ wishlistReady: boolean }>)[0].wishlistReady).toBe(false);
  });
  it.each([
    { raw: undefined }, { raw: null }, { raw: '' }, { raw: '  ' }, { raw: 'a note' },
    { raw: [] }, { raw: [' '] }, { raw: [' ', 'tea'] },
  ])('uses the same readiness rule as matching for $raw', async ({ raw }) => {
    const d = setup(); await createRoom({ userId: 'host', body: valid }, d);
    d.repo.members[0].wishlist = raw as unknown as string[];
    const response = await getStatus({ roomId: 'room-1', userId: 'host' }, d);
    expect((response.body.members as Array<{ wishlistReady: boolean }>)[0].wishlistReady).toBe(isWishlistReady(raw));
  });
  it('writes the member wishlist and conditional META version bump in one DynamoDB transaction', async () => {
    const send = vi.fn().mockResolvedValue({});
    const repo = createDynamoRoomsRepository('MemoryExchangeTable', { send } as unknown as DynamoDBDocumentClient);
    expect(await repo.saveWishlist('room-1', 'host', ['tea'])).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0][0] as TransactWriteCommand;
    expect(command).toBeInstanceOf(TransactWriteCommand);
    const items = command.input.TransactItems!;
    expect(items).toHaveLength(2);
    expect(items[0].Update).toMatchObject({ Key: { PK: 'ROOM#room-1', SK: 'META' }, ConditionExpression: '#phase = :lobby AND attribute_exists(#version)', ExpressionAttributeValues: { ':lobby': 'LOBBY', ':one': 1 } });
    expect(items[1].Update).toMatchObject({ Key: { PK: 'ROOM#room-1', SK: 'MEMBER#host' }, ConditionExpression: '#status = :active', ExpressionAttributeValues: { ':wish': ['tea'], ':active': 'ACTIVE' } });
  });
});
