import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { Invite, Member, Room, RoomsRepository } from './types';

/** Atomic writes protect room capacity, membership and phase against concurrent requests. */
export function createDynamoRoomsRepository(tableName: string, client = DynamoDBDocumentClient.from(new DynamoDBClient({}))): RoomsRepository {
  const key = (roomId: string, sk: string) => ({ PK: `ROOM#${roomId}`, SK: sk });
  const conditional = (err: unknown) => err instanceof Error && (err.name === 'TransactionCanceledException' || err.name === 'ConditionalCheckFailedException');
  const get = async <T>(Key: Record<string, string>) => (await client.send(new GetCommand({ TableName: tableName, Key, ConsistentRead: true }))).Item as T | undefined;
  const items = async (roomId: string, prefix: string): Promise<Record<string, unknown>[]> => {
    const all: Record<string, unknown>[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await client.send(new QueryCommand({ TableName: tableName, KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)', ExpressionAttributeValues: { ':pk': `ROOM#${roomId}`, ':prefix': prefix }, ConsistentRead: true, ExclusiveStartKey: start }));
      all.push(...(page.Items ?? [])); start = page.LastEvaluatedKey;
    } while (start);
    return all;
  };
  return {
    async createRoom(room, host, invite) {
      try {
        await client.send(new TransactWriteCommand({ TransactItems: [room, host, invite].map(Item => ({ Put: { TableName: tableName, Item, ConditionExpression: 'attribute_not_exists(PK)' } })) })); return true;
      } catch (err) { if (conditional(err)) return false; throw err; }
    },
    async getInvite(code) { return (await get<Invite>({ PK: `INVITE#${code}`, SK: 'LOOKUP' })) ?? null; },
    async getRoom(roomId) { return (await get<Room>(key(roomId, 'META'))) ?? null; },
    async getMember(roomId, userId) { return (await get<Member>(key(roomId, `MEMBER#${userId}`))) ?? null; },
    async listMembers(roomId) { return await items(roomId, 'MEMBER#') as unknown as Member[]; },
    async getProgress(roomId) {
      const [assignments, cards, opens] = await Promise.all([items(roomId, 'ASSIGN#GIVER#'), items(roomId, 'CARD#'), items(roomId, 'OPEN#')]);
      const ids = new Set(assignments.map(a => a.assignmentId).filter((v): v is string => typeof v === 'string'));
      return { sealed: cards.filter(c => c.status === 'SEALED' && typeof c.assignmentId === 'string' && ids.has(c.assignmentId)).length, opened: opens.filter(o => typeof o.assignmentId === 'string' && ids.has(o.assignmentId)).length };
    },
    async joinRoom(room, member, now) {
      try {
        await client.send(new TransactWriteCommand({ TransactItems: [
          { Update: { TableName: tableName, Key: key(room.roomId, 'META'), UpdateExpression: 'SET memberCount = memberCount + :one, #v = #v + :one', ConditionExpression: '#phase = :lobby AND memberCount < :max AND inviteExpiresAt > :now AND inviteCode = :code', ExpressionAttributeNames: { '#phase': 'phase', '#v': 'version' }, ExpressionAttributeValues: { ':one': 1, ':max': 12, ':lobby': 'LOBBY', ':now': now, ':code': room.inviteCode } } },
          { Put: { TableName: tableName, Item: member, ConditionExpression: 'attribute_not_exists(PK)' } },
        ] })); return true;
      } catch (err) { if (conditional(err)) return false; throw err; }
    },
    async saveWishlist(roomId, userId, wishlist) {
      try {
        // A draw must not commit from a stale wishlist snapshot. Both the
        // membership write and META version bump therefore succeed or fail together.
        await client.send(new TransactWriteCommand({ TransactItems: [
          { Update: { TableName: tableName, Key: key(roomId, 'META'),
            UpdateExpression: 'SET #version = #version + :one',
            ConditionExpression: '#phase = :lobby AND attribute_exists(#version)',
            ExpressionAttributeNames: { '#phase': 'phase', '#version': 'version' },
            ExpressionAttributeValues: { ':lobby': 'LOBBY', ':one': 1 } } },
          { Update: { TableName: tableName, Key: key(roomId, `MEMBER#${userId}`),
            UpdateExpression: 'SET wishlist = :wish', ConditionExpression: '#status = :active',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':wish': wishlist, ':active': 'ACTIVE' } } },
        ] })); return true;
      } catch (err) { if (conditional(err)) return false; throw err; }
    },
    async dropLobbyMember(roomId, hostId, memberId) {
      try {
        await client.send(new TransactWriteCommand({ TransactItems: [
          { Update: { TableName: tableName, Key: key(roomId, 'META'), UpdateExpression: 'SET memberCount = memberCount - :one, #v = #v + :one', ConditionExpression: 'hostId = :host AND #phase = :lobby AND memberCount > :one', ExpressionAttributeNames: { '#phase': 'phase', '#v': 'version' }, ExpressionAttributeValues: { ':host': hostId, ':lobby': 'LOBBY', ':one': 1 } } },
          { Update: { TableName: tableName, Key: key(roomId, `MEMBER#${memberId}`), UpdateExpression: 'SET #status = :dropped', ConditionExpression: '#status = :active', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':dropped': 'DROPPED', ':active': 'ACTIVE' } } },
        ] })); return true;
      } catch (err) { if (conditional(err)) return false; throw err; }
    },
  };
}
