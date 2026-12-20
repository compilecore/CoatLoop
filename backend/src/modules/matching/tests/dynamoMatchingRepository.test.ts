import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { createDynamoComposerRepository } from '../../composer/awsAdapters';
import {
  buildOutgoingAssignmentItem,
  cardSortKey,
  exclusionsSortKey,
  incomingAssignmentSortKey,
  isWishlistReady,
  memberSortKey,
  normalizeWishlist,
  outgoingAssignmentSortKey,
  roomPartitionKey,
} from '../repositories/dynamoMappers';
import {
  DynamoDBMatchingRepository,
  MatchingRepositoryError,
  createDynamoMatchingRepositoryFromEnv,
} from '../repositories/dynamoMatchingRepository';

function createMockDocClient(
  handler: (command: unknown) => Promise<unknown> | unknown
): { client: DynamoDBDocumentClient; sent: unknown[] } {
  const sent: unknown[] = [];
  const client = {
    send: vi.fn(async (command: unknown) => {
      sent.push(command);
      return handler(command);
    }),
  } as unknown as DynamoDBDocumentClient;
  return { client, sent };
}

describe('dynamoMappers & configuration guards', () => {
  it('constructs canonical PK/SK keys and normalizes Person 1 wishlist arrays', () => {
    expect(roomPartitionKey('r1')).toBe('ROOM#r1');
    expect(memberSortKey('u1')).toBe('MEMBER#u1');
    expect(exclusionsSortKey('u1')).toBe('EXCL#u1');
    expect(outgoingAssignmentSortKey('u1')).toBe('ASSIGN#GIVER#u1');
    expect(incomingAssignmentSortKey('u2')).toBe('ASSIGN#RECIPIENT#u2');
    expect(cardSortKey('a1')).toBe('CARD#a1');

    expect(normalizeWishlist(['Books', 'Dark chocolate'])).toBe('Books, Dark chocolate');
    expect(normalizeWishlist(['  Coffee  ', '   ', 'Tea'])).toBe('Coffee, Tea');
    expect(normalizeWishlist([])).toBeNull();
    expect(normalizeWishlist(['   '])).toBeNull();
    expect(normalizeWishlist(null)).toBeNull();
    expect(normalizeWishlist(undefined)).toBeNull();

    expect(isWishlistReady(['Books'])).toBe(true);
    expect(isWishlistReady(['', 'Tea'])).toBe(true);
    expect(isWishlistReady('Books, Dark chocolate')).toBe(true);
    expect(isWishlistReady(null)).toBe(false);
    expect(isWishlistReady(undefined)).toBe(false);
    expect(isWishlistReady([])).toBe(false);
    expect(isWishlistReady([''])).toBe(false);
    expect(isWishlistReady(['   '])).toBe(false);
    expect(isWishlistReady('')).toBe(false);
    expect(isWishlistReady('   ')).toBe(false);
    expect(isWishlistReady(123)).toBe(false);
  });

  it('requires a configured TABLE_NAME and never falls back silently', () => {
    expect(() => new DynamoDBMatchingRepository({ tableName: '' })).toThrow(
      MatchingRepositoryError
    );

    const prev = process.env.TABLE_NAME;
    delete process.env.TABLE_NAME;
    try {
      expect(() => createDynamoMatchingRepositoryFromEnv()).toThrow(MatchingRepositoryError);
    } finally {
      if (prev !== undefined) process.env.TABLE_NAME = prev;
    }
  });
});

describe('DynamoDBMatchingRepository — read operations & composer compatibility', () => {
  it('reads room metadata, normalizes member wishlists, and handles missing/malformed records', async () => {
    const { client, sent } = createMockDocClient(async (cmd) => {
      if (cmd instanceof GetCommand) {
        const pk = cmd.input.Key?.PK;
        const sk = cmd.input.Key?.SK;
        if (pk === 'ROOM#room-1' && sk === 'META') {
          return {
            Item: {
              PK: 'ROOM#room-1',
              SK: 'META',
              roomId: 'room-1',
              roomName: 'Friends',
              hostId: 'u-1',
              phase: 'LOBBY',
              budget: 500,
              revealAt: '2026-12-25T18:00:00.000Z',
              inviteCode: 'secret-invite',
              inviteExpiresAt: '2026-12-24T18:00:00.000Z',
              memberCount: 2,
              version: 4,
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          };
        }
        if (sk === 'MEMBER#u-1') {
          return {
            Item: {
              PK: 'ROOM#room-1',
              SK: 'MEMBER#u-1',
              userId: 'u-1',
              displayName: 'Ananya',
              wishlist: ['Books', 'Dark chocolate'],
              status: 'ACTIVE',
            },
          };
        }
        if (sk === 'MEMBER#u-empty') {
          return {
            Item: {
              PK: 'ROOM#room-1',
              SK: 'MEMBER#u-empty',
              userId: 'u-empty',
              displayName: 'Bharat',
              wishlist: [],
              status: 'ACTIVE',
            },
          };
        }
        if (sk === 'MEMBER#u-bad') {
          return {
            Item: {
              PK: 'ROOM#room-1',
              SK: 'MEMBER#u-bad',
              userId: 'u-bad',
              displayName: 'Broken',
              wishlist: [],
              status: 'UNKNOWN_STATUS',
            },
          };
        }
      }
      return { Item: undefined };
    });

    const repo = new DynamoDBMatchingRepository({ tableName: 'MemoryExchangeTable', client });

    const room = await repo.getRoom('room-1');
    expect(room).toEqual({
      roomId: 'room-1',
      hostId: 'u-1',
      phase: 'LOBBY',
      version: 4,
      revealAt: '2026-12-25T18:00:00.000Z',
    });

    expect(await repo.getRoom('missing-room')).toBeNull();

    const m1 = await repo.getMember('room-1', 'u-1');
    expect(m1).toEqual({
      userId: 'u-1',
      displayName: 'Ananya',
      wishlist: 'Books, Dark chocolate',
      rawWishlist: ['Books', 'Dark chocolate'],
      status: 'ACTIVE',
    });

    const mEmpty = await repo.getMember('room-1', 'u-empty');
    expect(mEmpty?.wishlist).toBeNull();
    expect(mEmpty?.rawWishlist).toEqual([]);

    await expect(repo.getMember('room-1', 'u-bad')).rejects.toMatchObject({
      name: 'MatchingRepositoryError',
      kind: 'INVALID_DATA',
    });

    // All reads used ConsistentRead: true against MemoryExchangeTable.
    expect(
      sent.every(
        (c) =>
          c instanceof GetCommand &&
          c.input.TableName === 'MemoryExchangeTable' &&
          c.input.ConsistentRead === true
      )
    ).toBe(true);
  });

  it('retrieves active outgoing and incoming assignments sharing assignmentId and compatible with Person 3 composer', async () => {
    const outgoingItem = buildOutgoingAssignmentItem({
      assignmentId: 'assign-1',
      roomId: 'room-1',
      giverId: 'u-1',
      recipientId: 'u-2',
      reassigned: false,
      recipientName: 'Bharat',
      recipientWishlist: 'Coffee, Tea',
    });

    const { client } = createMockDocClient(async (cmd) => {
      if (cmd instanceof GetCommand) {
        const sk = cmd.input.Key?.SK;
        if (sk === 'ASSIGN#GIVER#u-1') return { Item: outgoingItem };
        if (sk === 'ASSIGN#RECIPIENT#u-2') {
          return {
            Item: {
              PK: 'ROOM#room-1',
              SK: 'ASSIGN#RECIPIENT#u-2',
              assignmentId: 'assign-1',
              roomId: 'room-1',
              giverId: 'u-1',
              recipientId: 'u-2',
              status: 'ACTIVE',
            },
          };
        }
        if (sk === 'ASSIGN#GIVER#u-inactive') {
          return {
            Item: {
              PK: 'ROOM#room-1',
              SK: 'ASSIGN#GIVER#u-inactive',
              assignmentId: 'assign-old',
              roomId: 'room-1',
              giverId: 'u-inactive',
              recipientId: 'u-2',
              status: 'DROPPED',
            },
          };
        }
      }
      return { Item: undefined };
    });

    const repo = new DynamoDBMatchingRepository({ tableName: 'MemoryExchangeTable', client });

    const active = await repo.getActiveAssignment('room-1', 'u-1');
    const incoming = await repo.getIncomingAssignment('room-1', 'u-2');
    expect(active?.assignmentId).toBe('assign-1');
    expect(incoming?.assignmentId).toBe('assign-1');
    expect(incoming?.giverId).toBe('u-1');
    expect(await repo.getActiveAssignment('room-1', 'u-inactive')).toBeNull();

    // Verify Person 3's createDynamoComposerRepository reads the written item directly
    // without needing a fallback MEMBER# read or hitting string[] wishlist issues.
    const composerRepo = createDynamoComposerRepository({
      tableName: 'MemoryExchangeTable',
      client,
    });
    const composerView = await composerRepo.getActiveAssignment('room-1', 'u-1');
    expect(composerView).toEqual({
      assignmentId: 'assign-1',
      giverId: 'u-1',
      recipientId: 'u-2',
      recipientName: 'Bharat',
      recipientWishlist: 'Coffee, Tea',
    });
  });

  it('paginates getMatchingSnapshot via LastEvaluatedKey with ProjectionExpression and excludes card contents', async () => {
    let queryCount = 0;
    const { client, sent } = createMockDocClient(async (cmd) => {
      if (cmd instanceof QueryCommand) {
        queryCount += 1;
        if (queryCount === 1) {
          return {
            Items: [
              {
                PK: 'ROOM#room-1',
                SK: 'META',
                roomId: 'room-1',
                hostId: 'u-1',
                phase: 'DRAWN',
                version: 3,
                revealAt: '2026-12-25T18:00:00.000Z',
              },
              {
                PK: 'ROOM#room-1',
                SK: 'MEMBER#u-1',
                userId: 'u-1',
                displayName: 'Ananya',
                wishlist: ['Books'],
                status: 'ACTIVE',
              },
              {
                PK: 'ROOM#room-1',
                SK: 'MEMBER#u-2',
                userId: 'u-2',
                displayName: 'Bharat',
                wishlist: [],
                status: 'ACTIVE',
              },
            ],
            LastEvaluatedKey: { PK: 'ROOM#room-1', SK: 'MEMBER#u-2' },
          };
        }
        return {
          Items: [
            {
              PK: 'ROOM#room-1',
              SK: 'EXCL#u-1',
              giverId: 'u-1',
              excludedUserIds: ['u-2'],
            },
            {
              PK: 'ROOM#room-1',
              SK: 'ASSIGN#GIVER#u-1',
              assignmentId: 'a-1',
              roomId: 'room-1',
              giverId: 'u-1',
              recipientId: 'u-2',
              status: 'ACTIVE',
              reassigned: false,
            },
            {
              PK: 'ROOM#room-1',
              SK: 'CARD#a-1',
              assignmentId: 'a-1',
              status: 'SEALED',
              version: 2,
            },
          ],
        };
      }
      return {};
    });

    const repo = new DynamoDBMatchingRepository({ tableName: 'MemoryExchangeTable', client });
    const snapshot = await repo.getMatchingSnapshot('room-1');

    expect(queryCount).toBe(2);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.room.version).toBe(3);
    expect(snapshot?.members).toHaveLength(2);
    expect(snapshot?.exclusions.get('u-1')).toEqual(new Set(['u-2']));
    expect(snapshot?.assignments).toHaveLength(1);
    expect(snapshot?.cardsByAssignmentId.get('a-1')).toEqual({
      assignmentId: 'a-1',
      status: 'SEALED',
      version: 2,
    });

    const firstQuery = sent[0] as QueryCommand;
    expect(firstQuery.input.ConsistentRead).toBe(true);
    expect(firstQuery.input.ProjectionExpression).toBeDefined();
    expect(firstQuery.input.ProjectionExpression).not.toContain('letter');
    expect(firstQuery.input.ProjectionExpression).not.toContain('photoKey');
    expect(firstQuery.input.ProjectionExpression).not.toContain('audioKey');
  });

  it('ignores malformed legacy EXCL# items safely during getMatchingSnapshot', async () => {
    const { client } = createMockDocClient(async (cmd) => {
      if (cmd instanceof QueryCommand) {
        return {
          Items: [
            {
              PK: 'ROOM#room-1',
              SK: 'META',
              roomId: 'room-1',
              hostId: 'u-1',
              phase: 'LOBBY',
              version: 1,
              revealAt: '2026-12-25T18:00:00.000Z',
            },
            {
              PK: 'ROOM#room-1',
              SK: 'MEMBER#u-1',
              userId: 'u-1',
              displayName: 'Ananya',
              wishlist: ['Books'],
              status: 'ACTIVE',
            },
            {
              PK: 'ROOM#room-1',
              SK: 'MEMBER#u-2',
              userId: 'u-2',
              displayName: 'Bharat',
              wishlist: ['Coffee'],
              status: 'ACTIVE',
            },
            {
              PK: 'ROOM#room-1',
              SK: 'EXCL#u-1',
              giverId: 'u-1',
              excludedUserIds: 'legacy-corrupted-shape',
            },
          ],
        };
      }
      return {};
    });

    const repo = new DynamoDBMatchingRepository({ tableName: 'MemoryExchangeTable', client });
    const snapshot = await repo.getMatchingSnapshot('room-1');
    expect(snapshot).not.toBeNull();
    expect(snapshot?.members).toHaveLength(2);
    expect(snapshot?.exclusions.size).toBe(0);
  });

  it('distinguishes AWS access denied / throttling / validation errors from conditional conflicts', async () => {
    const accessDeniedErr = Object.assign(new Error('denied'), {
      name: 'AccessDeniedException',
    });
    const throttledErr = Object.assign(new Error('slow down'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'ProvisionedThroughputExceeded' }],
    });

    const repoDenied = new DynamoDBMatchingRepository({
      tableName: 'MemoryExchangeTable',
      client: createMockDocClient(async () => {
        throw accessDeniedErr;
      }).client,
    });
    await expect(repoDenied.getRoom('room-1')).rejects.toMatchObject({
      name: 'MatchingRepositoryError',
      kind: 'ACCESS_DENIED',
    });

    const repoThrottled = new DynamoDBMatchingRepository({
      tableName: 'MemoryExchangeTable',
      client: createMockDocClient(async (cmd) => {
        if (cmd instanceof TransactWriteCommand) throw throttledErr;
        return {};
      }).client,
    });
    await expect(
      repoThrottled.saveExclusionsConditional({
        roomId: 'room-1',
        giverId: 'u-1',
        excludedUserIds: [],
        expectedRoomPhase: 'LOBBY',
        expectedRoomVersion: 1,
        nextRoomVersion: 2,
        updatedAt: '2026-12-20T00:00:00.000Z',
      })
    ).rejects.toMatchObject({
      name: 'MatchingRepositoryError',
      kind: 'THROTTLED',
    });
  });
});
