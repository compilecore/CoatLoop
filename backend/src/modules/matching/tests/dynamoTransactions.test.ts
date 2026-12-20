import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  DYNAMODB_MAX_TRANSACTION_ITEMS,
  DynamoDBMatchingRepository,
  MatchingRepositoryError,
  assertValidTransactionItems,
} from '../repositories/dynamoMatchingRepository';
import type { CommitDrawCommand, CommitRepairCommand } from '../repositories/matchingRepository';

function captureTransactions(errorToThrow?: unknown) {
  const commands: TransactWriteCommand[] = [];
  const client = {
    send: vi.fn(async (cmd: unknown) => {
      if (cmd instanceof TransactWriteCommand) {
        commands.push(cmd);
      }
      if (errorToThrow) {
        throw errorToThrow;
      }
      return {};
    }),
  } as unknown as DynamoDBDocumentClient;

  return {
    repo: new DynamoDBMatchingRepository({ tableName: 'MemoryExchangeTable', client }),
    commands,
  };
}

function itemKey(item: NonNullable<TransactWriteCommand['input']['TransactItems']>[number]): string {
  const key =
    item.Put?.Item ??
    item.Update?.Key ??
    item.Delete?.Key ??
    item.ConditionCheck?.Key;
  return `${String(key?.PK)}|${String(key?.SK)}`;
}

describe('DynamoDBMatchingRepository — transactions & concurrency conditions', () => {
  it('builds conditional exclusion transaction using combined Update on META (no duplicate keys)', async () => {
    const { repo, commands } = captureTransactions();

    const res = await repo.saveExclusionsConditional({
      roomId: 'room-1',
      giverId: 'u-1',
      excludedUserIds: ['u-3', 'u-2', 'u-2'],
      expectedRoomPhase: 'LOBBY',
      expectedRoomVersion: 2,
      nextRoomVersion: 3,
      updatedAt: '2026-12-20T00:00:00.000Z',
    });

    expect(res).toEqual({ ok: true, roomVersion: 3 });
    expect(commands).toHaveLength(1);
    const items = commands[0].input.TransactItems ?? [];
    expect(items).toHaveLength(5); // META Update + giver check + 2 target checks + EXCL Put

    const keys = items.map(itemKey);
    expect(new Set(keys).size).toBe(items.length);
    expect(items[0].Update?.Key).toEqual({ PK: 'ROOM#room-1', SK: 'META' });
    expect(items[0].Update?.ConditionExpression).toContain('#phase = :expectedPhase');
    expect(items[0].Update?.ConditionExpression).toContain('#version = :expectedVersion');

    // Empty exclusion list issues Delete on EXCL#
    await repo.saveExclusionsConditional({
      roomId: 'room-1',
      giverId: 'u-1',
      excludedUserIds: [],
      expectedRoomPhase: 'LOBBY',
      expectedRoomVersion: 3,
      nextRoomVersion: 4,
      updatedAt: '2026-12-20T00:01:00.000Z',
    });
    const deleteItems = commands[1].input.TransactItems ?? [];
    expect(deleteItems.some((i) => i.Delete?.Key?.SK === 'EXCL#u-1')).toBe(true);
  });

  it('constructs atomic initial draw transaction at max 12-member room size with unique keys', async () => {
    const { repo, commands } = captureTransactions();
    const ids = Array.from({ length: 12 }, (_, i) => `u-${String(i + 1).padStart(2, '0')}`);

    const cmd: CommitDrawCommand = {
      roomId: 'room-12',
      expectedRoomPhase: 'LOBBY',
      expectedRoomVersion: 1,
      nextRoomVersion: 2,
      expectedMemberCount: 12,
      expectedActiveMemberIds: ids,
      expectedMembers: ids.map((userId, idx) => ({
        userId,
        wishlist: idx % 2 === 0 ? 'Books, Tea' : 'Coffee',
        rawWishlist: idx % 2 === 0 ? ['Books', 'Tea'] : ['Coffee'],
      })),
      expectedExclusions: new Map([['u-01', new Set(['u-02'])]]),
      assignments: ids.map((giverId, idx) => ({
        assignmentId: `assign-${idx + 1}`,
        roomId: 'room-12',
        giverId,
        recipientId: ids[(idx + 1) % 12],
        reassigned: false,
        recipientName: `Member ${idx + 1}`,
        recipientWishlist: idx % 2 === 0 ? 'Books, Tea' : 'Coffee',
      })),
      drawnAt: '2026-12-20T01:00:00.000Z',
    };

    const res = await repo.commitDraw(cmd);
    expect(res).toEqual({ ok: true, roomVersion: 2 });
    const items = commands[0].input.TransactItems ?? [];

    // 1 META Update + 12 MEMBER ConditionCheck (status + wishlist) + 12 ASSIGN#GIVER Put + 12 ASSIGN#RECIPIENT Put = 37
    // (No EXCL# checks: legacy exclusion records cannot block or conflict with unrestricted draws.)
    expect(items).toHaveLength(37);
    expect(items.length).toBeLessThanOrEqual(DYNAMODB_MAX_TRANSACTION_ITEMS);
    expect(new Set(items.map(itemKey)).size).toBe(items.length);

    // Verify member ConditionCheck compares stored List representation (rawWishlist), not normalized string.
    const firstMemberCheck = items.find(
      (i) => i.ConditionCheck?.Key?.SK === 'MEMBER#u-01'
    )?.ConditionCheck;
    expect(firstMemberCheck?.ConditionExpression).toBe('#status = :active AND wishlist = :expectedWishlist');
    expect(firstMemberCheck?.ExpressionAttributeValues).toEqual({
      ':active': 'ACTIVE',
      ':expectedWishlist': ['Books', 'Tea'],
    });
    expect(items.some((i) => i.ConditionCheck?.Key?.SK?.toString().startsWith('EXCL#'))).toBe(false);

    // Every outgoing and incoming assignment has attribute_not_exists(PK) and status: ACTIVE
    const outgoingPuts = items.filter((i) => i.Put?.Item?.SK?.toString().startsWith('ASSIGN#GIVER#'));
    const incomingPuts = items.filter((i) =>
      i.Put?.Item?.SK?.toString().startsWith('ASSIGN#RECIPIENT#')
    );
    expect(outgoingPuts).toHaveLength(12);
    expect(incomingPuts).toHaveLength(12);
    expect(outgoingPuts.every((p) => p.Put?.ConditionExpression === 'attribute_not_exists(PK)')).toBe(
      true
    );
    expect(outgoingPuts[0].Put?.Item?.status).toBe('ACTIVE');
  });

  it('constructs atomic 12-member dropout repair transaction with card checks, no CARD writes, and unique keys', async () => {
    const { repo, commands } = captureTransactions();
    const ids = Array.from({ length: 12 }, (_, i) => `u-${String(i + 1).padStart(2, '0')}`);
    const dropped = 'u-02';
    const survivors = ids.filter((id) => id !== dropped);

    // Cycle u-01 -> u-02 -> u-03 -> ... -> u-12 -> u-01; u-02 drops -> only u-01 changes to u-03.
    const existing = ids.map((giverId, idx) => ({
      assignmentId: `orig-${idx + 1}`,
      giverId,
      recipientId: ids[(idx + 1) % 12],
    }));

    const cmd: CommitRepairCommand = {
      roomId: 'room-12',
      droppedUserId: dropped,
      expectedRoomPhase: 'DRAWN',
      expectedRoomVersion: 2,
      nextRoomVersion: 3,
      expectedMemberCount: 12,
      expectedActiveMemberIds: ids,
      expectedExclusions: new Map(),
      expectedAssignmentIds: existing.map((e) => e.assignmentId),
      expectedExistingAssignments: existing,
      expectedCardStates: [
        { assignmentId: 'orig-1', exists: false },
        { assignmentId: 'orig-3', exists: true, status: 'SEALED', version: 2 },
        ...existing.slice(3).map((e) => ({
          assignmentId: e.assignmentId,
          exists: true as const,
          status: 'DRAFT' as const,
          version: 1,
        })),
        { assignmentId: 'orig-2', exists: false },
      ],
      removedOutgoingGiverIds: [dropped],
      removedIncomingRecipientIds: [dropped],
      upsertedAssignments: survivors.map((giverId) => {
        if (giverId === 'u-01') {
          return {
            assignmentId: 'new-assign-1',
            roomId: 'room-12',
            giverId: 'u-01',
            recipientId: 'u-03',
            reassigned: true,
            recipientName: 'Member 3',
            recipientWishlist: null,
          };
        }
        const orig = existing.find((e) => e.giverId === giverId)!;
        return {
          assignmentId: orig.assignmentId,
          roomId: 'room-12',
          giverId,
          recipientId: orig.recipientId,
          reassigned: false,
        };
      }),
      repairedAt: '2026-12-20T02:00:00.000Z',
    };

    const res = await repo.commitRepair(cmd);
    expect(res).toEqual({ ok: true, roomVersion: 3 });

    const items = commands[0].input.TransactItems ?? [];
    // 1 META Update + 1 dropped MEMBER Update + 11 survivor MEMBER checks
    // + 12 CARD checks + 12 ASSIGN#GIVER (1 Delete, 1 Put, 10 ConditionCheck) + 12 ASSIGN#RECIPIENT (1 Delete, 1 Put, 10 ConditionCheck) = 49
    expect(items).toHaveLength(49);
    expect(items.length).toBeLessThanOrEqual(DYNAMODB_MAX_TRANSACTION_ITEMS);
    expect(new Set(items.map(itemKey)).size).toBe(items.length);
    expect(items.some((i) => i.ConditionCheck?.Key?.SK?.toString().startsWith('EXCL#'))).toBe(false);

    // No Put, Update, or Delete ever touches CARD# items.
    const cardWrites = items.filter((i) => {
      const k = i.Put?.Item?.SK ?? i.Update?.Key?.SK ?? i.Delete?.Key?.SK;
      return typeof k === 'string' && k.startsWith('CARD#');
    });
    expect(cardWrites).toHaveLength(0);

    // Previously absent card checks attribute_not_exists(PK); existing cards check status & version.
    const absentCardCheck = items.find(
      (i) => i.ConditionCheck?.Key?.SK === 'CARD#orig-1'
    )?.ConditionCheck;
    expect(absentCardCheck?.ConditionExpression).toBe('attribute_not_exists(PK)');

    const sealedCardCheck = items.find(
      (i) => i.ConditionCheck?.Key?.SK === 'CARD#orig-3'
    )?.ConditionCheck;
    expect(sealedCardCheck?.ConditionExpression).toBe(
      '#status = :cardStatus AND #version = :cardVersion'
    );
    expect(sealedCardCheck?.ExpressionAttributeValues).toEqual({
      ':cardStatus': 'SEALED',
      ':cardVersion': 2,
    });

    // Unchanged outgoing assignment (u-03) uses ConditionCheck instead of overwriting Put.
    const unchangedCheck = items.find(
      (i) => i.ConditionCheck?.Key?.SK === 'ASSIGN#GIVER#u-03'
    );
    expect(unchangedCheck).toBeDefined();

    // Dropped member uses partial Update SET #status = :dropped (never Put overwrite).
    const droppedUpdate = items.find(
      (i) => i.Update?.Key?.SK === 'MEMBER#u-02'
    )?.Update;
    expect(droppedUpdate?.UpdateExpression).toBe('SET #status = :dropped');
    expect(droppedUpdate?.ConditionExpression).toBe('#status = :active');

    // META decrements memberCount and bumps version.
    const metaUpdate = items.find((i) => i.Update?.Key?.SK === 'META')?.Update;
    expect(metaUpdate?.UpdateExpression).toContain('memberCount = memberCount - :one');
  });

  it('maps conditional transaction failures (version, membership, assignment ID, card creation/seal) to CONFLICT', async () => {
    const conflictErr = Object.assign(new Error('Transaction cancelled'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
    });
    const { repo } = captureTransactions(conflictErr);

    const drawConflict = await repo.commitDraw({
      roomId: 'room-1',
      expectedRoomPhase: 'LOBBY',
      expectedRoomVersion: 1,
      nextRoomVersion: 2,
      expectedActiveMemberIds: ['u-1', 'u-2'],
      expectedExclusions: new Map(),
      assignments: [
        { assignmentId: 'a1', roomId: 'room-1', giverId: 'u-1', recipientId: 'u-2', reassigned: false },
        { assignmentId: 'a2', roomId: 'room-1', giverId: 'u-2', recipientId: 'u-1', reassigned: false },
      ],
      drawnAt: '2026-12-20T00:00:00.000Z',
    });
    expect(drawConflict).toMatchObject({ ok: false, reason: 'CONFLICT' });

    const repairConflict = await repo.commitRepair({
      roomId: 'room-1',
      droppedUserId: 'u-2',
      expectedRoomPhase: 'DRAWN',
      expectedRoomVersion: 2,
      nextRoomVersion: 3,
      expectedActiveMemberIds: ['u-1', 'u-2', 'u-3'],
      expectedExclusions: new Map(),
      expectedAssignmentIds: ['a1', 'a2', 'a3'],
      expectedCardStates: [{ assignmentId: 'a1', exists: false }],
      removedOutgoingGiverIds: ['u-2'],
      removedIncomingRecipientIds: ['u-2'],
      upsertedAssignments: [
        { assignmentId: 'a4', roomId: 'room-1', giverId: 'u-1', recipientId: 'u-3', reassigned: true },
        { assignmentId: 'a5', roomId: 'room-1', giverId: 'u-3', recipientId: 'u-1', reassigned: true },
      ],
      repairedAt: '2026-12-20T00:00:00.000Z',
    });
    expect(repairConflict).toMatchObject({ ok: false, reason: 'CONFLICT' });
  });

  it('rejects duplicate PK/SK actions or oversized transactions before sending to DynamoDB', async () => {
    expect(() =>
      assertValidTransactionItems([
        { ConditionCheck: { TableName: 'T', Key: { PK: 'ROOM#r', SK: 'META' }, ConditionExpression: 'a = :b' } },
        { Update: { TableName: 'T', Key: { PK: 'ROOM#r', SK: 'META' }, UpdateExpression: 'SET v = :v' } },
      ])
    ).toThrow(MatchingRepositoryError);

    const { repo, commands } = captureTransactions();
    await expect(
      repo.commitRepair({
        roomId: 'room-1',
        droppedUserId: 'u-2',
        expectedRoomPhase: 'DRAWN',
        expectedRoomVersion: 2,
        nextRoomVersion: 3,
        expectedActiveMemberIds: ['u-1', 'u-2', 'u-3'],
        expectedExclusions: new Map(),
        expectedAssignmentIds: ['a1', 'a2', 'a3'],
        expectedCardStates: [],
        removedOutgoingGiverIds: ['u-1'],
        removedIncomingRecipientIds: ['u-2'],
        upsertedAssignments: [
          { assignmentId: 'a4', roomId: 'room-1', giverId: 'u-1', recipientId: 'u-3', reassigned: true },
        ],
        repairedAt: '2026-12-20T00:00:00.000Z',
      })
    ).rejects.toMatchObject({ kind: 'INVALID_TRANSACTION' });
    expect(commands).toHaveLength(0);
  });
});
