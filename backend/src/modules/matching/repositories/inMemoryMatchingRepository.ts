import { normalizeWishlist } from './dynamoMappers';
import type { Exclusions, RoomPhase, UserId } from '../types';
import type {
  AssignmentRecord,
  CardSnapshot,
  CommitDrawCommand,
  CommitRepairCommand,
  ExpectedCardState,
  MatchingMember,
  MatchingRepository,
  MatchingRoom,
  MatchingSnapshot,
  RepositoryCommitResult,
  SaveExclusionsCommand,
} from './matchingRepository';

interface RoomState {
  room: MatchingRoom;
  members: Map<UserId, MatchingMember>;
  exclusions: Map<UserId, Set<UserId>>;
  outgoingAssignments: Map<UserId, AssignmentRecord>;
  incomingAssignments: Map<UserId, AssignmentRecord>;
  cards: Map<string, CardSnapshot>;
}

function cloneRoom(room: MatchingRoom): MatchingRoom {
  return { ...room };
}

function cloneMember(member: MatchingMember): MatchingMember {
  return {
    ...member,
    ...(member.rawWishlist !== undefined ? { rawWishlist: member.rawWishlist.slice() } : {}),
  };
}

function cloneAssignment(record: AssignmentRecord): AssignmentRecord {
  return { ...record };
}

function cloneCard(card: CardSnapshot): CardSnapshot {
  return { ...card };
}

function cloneExclusions(exclusions: ReadonlyMap<UserId, ReadonlySet<UserId>>): Map<UserId, Set<UserId>> {
  const copy = new Map<UserId, Set<UserId>>();
  for (const [giverId, targets] of exclusions.entries()) {
    if (targets.size > 0) {
      copy.set(giverId, new Set(targets));
    }
  }
  return copy;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameIdSet(actual: Iterable<string>, expected: readonly string[]): boolean {
  const actualSorted = Array.from(new Set(actual)).sort(compareStrings);
  const expectedSorted = Array.from(new Set(expected)).sort(compareStrings);
  if (actualSorted.length !== expectedSorted.length) return false;
  for (let i = 0; i < actualSorted.length; i += 1) {
    if (actualSorted[i] !== expectedSorted[i]) return false;
  }
  return true;
}

function verifyCardExpectations(
  cards: ReadonlyMap<string, CardSnapshot>,
  expectations: readonly ExpectedCardState[]
): boolean {
  for (const expected of expectations) {
    const actual = cards.get(expected.assignmentId);
    if (!expected.exists) {
      if (actual !== undefined) return false;
      continue;
    }

    if (
      actual === undefined ||
      actual.status !== expected.status ||
      actual.version !== expected.version
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Isolated, room-scoped in-memory implementation of MatchingRepository.
 *
 * Simulates DynamoDB conditional writes and atomic transactions by validating
 * every precondition and publishing the complete next state synchronously
 * (zero `await` gaps between check and write).
 *
 * IMPORTANT:
 * - This simulates repository semantics for local development and tests.
 *   It does NOT prove real DynamoDB concurrency or network behaviour.
 * - Never use this class as an automatic fallback in production.
 */
export class InMemoryMatchingRepository implements MatchingRepository {
  private readonly rooms = new Map<string, RoomState>();

  private activeMemberIds(state: RoomState): UserId[] {
    const ids: UserId[] = [];
    for (const member of state.members.values()) {
      if (member.status === 'ACTIVE') {
        ids.push(member.userId);
      }
    }
    return ids;
  }

  // -------------------------------------------------------------------------
  // MatchingRepository interface (production contract)
  // -------------------------------------------------------------------------

  async getRoom(roomId: string): Promise<MatchingRoom | null> {
    const state = this.rooms.get(roomId);
    return state ? cloneRoom(state.room) : null;
  }

  async getMember(roomId: string, userId: UserId): Promise<MatchingMember | null> {
    const state = this.rooms.get(roomId);
    if (!state) return null;
    const member = state.members.get(userId);
    return member ? cloneMember(member) : null;
  }

  async getMatchingSnapshot(roomId: string): Promise<MatchingSnapshot | null> {
    const state = this.rooms.get(roomId);
    if (!state) return null;

    const members = Array.from(state.members.values(), cloneMember);
    const assignments = Array.from(state.outgoingAssignments.values(), cloneAssignment);
    const cardsByAssignmentId = new Map<string, CardSnapshot>();
    for (const [assignmentId, card] of state.cards.entries()) {
      cardsByAssignmentId.set(assignmentId, cloneCard(card));
    }

    return {
      room: cloneRoom(state.room),
      members,
      exclusions: cloneExclusions(state.exclusions),
      assignments,
      cardsByAssignmentId,
    };
  }

  async getActiveAssignment(roomId: string, giverId: UserId): Promise<AssignmentRecord | null> {
    const state = this.rooms.get(roomId);
    if (!state) return null;
    const member = state.members.get(giverId);
    if (!member || member.status !== 'ACTIVE') return null;
    const record = state.outgoingAssignments.get(giverId);
    return record ? cloneAssignment(record) : null;
  }

  async getIncomingAssignment(
    roomId: string,
    recipientId: UserId
  ): Promise<AssignmentRecord | null> {
    const state = this.rooms.get(roomId);
    if (!state) return null;
    const member = state.members.get(recipientId);
    if (!member || member.status !== 'ACTIVE') return null;
    const record = state.incomingAssignments.get(recipientId);
    return record ? cloneAssignment(record) : null;
  }

  async saveExclusionsConditional(
    command: SaveExclusionsCommand
  ): Promise<RepositoryCommitResult> {
    const state = this.rooms.get(command.roomId);
    if (!state) {
      return { ok: false, reason: 'NOT_FOUND', message: 'Room not found.' };
    }

    // Synchronous validation + publish critical section.
    if (
      state.room.phase !== command.expectedRoomPhase ||
      state.room.version !== command.expectedRoomVersion
    ) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Room state changed concurrently. Please retry.',
      };
    }

    const giver = state.members.get(command.giverId);
    if (!giver || giver.status !== 'ACTIVE') {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Participant is not active in this room.',
      };
    }

    for (const targetId of command.excludedUserIds) {
      const target = state.members.get(targetId);
      if (!target || target.status !== 'ACTIVE') {
        return {
          ok: false,
          reason: 'CONFLICT',
          message: 'Exclusion references a participant who is not active.',
        };
      }
    }

    if (command.excludedUserIds.length === 0) {
      state.exclusions.delete(command.giverId);
    } else {
      state.exclusions.set(command.giverId, new Set(command.excludedUserIds));
    }

    state.room = {
      ...state.room,
      version: command.nextRoomVersion,
    };

    return { ok: true, roomVersion: state.room.version };
  }

  async commitDraw(command: CommitDrawCommand): Promise<RepositoryCommitResult> {
    const state = this.rooms.get(command.roomId);
    if (!state) {
      return { ok: false, reason: 'NOT_FOUND', message: 'Room not found.' };
    }

    // Validate all preconditions before publishing any change.
    if (
      state.room.phase !== command.expectedRoomPhase ||
      state.room.version !== command.expectedRoomVersion
    ) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Room phase or version changed before draw could commit.',
      };
    }

    if (state.outgoingAssignments.size > 0 || state.incomingAssignments.size > 0) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Draw assignments already exist for this room.',
      };
    }

    if (!sameIdSet(this.activeMemberIds(state), command.expectedActiveMemberIds)) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Room membership changed before draw could commit.',
      };
    }

    if (command.expectedMembers !== undefined) {
      for (const expectedMember of command.expectedMembers) {
        const current = state.members.get(expectedMember.userId);
        if (!current || current.status !== 'ACTIVE') {
          return {
            ok: false,
            reason: 'CONFLICT',
            message: 'Room membership changed before draw could commit.',
          };
        }
        if (current.wishlist !== expectedMember.wishlist) {
          return {
            ok: false,
            reason: 'CONFLICT',
            message: 'A participant wishlist changed before draw could commit.',
          };
        }
        if (
          expectedMember.rawWishlist !== undefined &&
          current.rawWishlist !== undefined &&
          !sameStringArray(current.rawWishlist, expectedMember.rawWishlist)
        ) {
          return {
            ok: false,
            reason: 'CONFLICT',
            message: 'A participant wishlist changed before draw could commit.',
          };
        }
      }
    }

    // Build complete replacement maps before mutating room state.
    const nextOutgoing = new Map<UserId, AssignmentRecord>();
    const nextIncoming = new Map<UserId, AssignmentRecord>();

    for (const record of command.assignments) {
      const cloned = cloneAssignment(record);
      if (nextOutgoing.has(cloned.giverId) || nextIncoming.has(cloned.recipientId)) {
        return {
          ok: false,
          reason: 'CONFLICT',
          message: 'Draw plan contains duplicate giver or recipient keys.',
        };
      }
      nextOutgoing.set(cloned.giverId, cloned);
      nextIncoming.set(cloned.recipientId, cloned);
    }

    // Atomic publish.
    state.outgoingAssignments = nextOutgoing;
    state.incomingAssignments = nextIncoming;
    state.room = {
      ...state.room,
      phase: 'DRAWN',
      version: command.nextRoomVersion,
    };

    return { ok: true, roomVersion: state.room.version };
  }

  async commitRepair(command: CommitRepairCommand): Promise<RepositoryCommitResult> {
    const state = this.rooms.get(command.roomId);
    if (!state) {
      return { ok: false, reason: 'NOT_FOUND', message: 'Room not found.' };
    }

    // Validate all preconditions synchronously before publishing any change.
    if (
      state.room.phase !== command.expectedRoomPhase ||
      state.room.version !== command.expectedRoomVersion
    ) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Room phase or version changed before repair could commit.',
      };
    }

    const droppedMember = state.members.get(command.droppedUserId);
    if (!droppedMember || droppedMember.status !== 'ACTIVE') {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Target participant is no longer active in this room.',
      };
    }

    if (!sameIdSet(this.activeMemberIds(state), command.expectedActiveMemberIds)) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Room membership changed before repair could commit.',
      };
    }

    const currentAssignmentIds = Array.from(
      state.outgoingAssignments.values(),
      (a) => a.assignmentId
    );
    if (!sameIdSet(currentAssignmentIds, command.expectedAssignmentIds)) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'Existing assignment snapshot changed before repair could commit.',
      };
    }

    if (!verifyCardExpectations(state.cards, command.expectedCardStates)) {
      return {
        ok: false,
        reason: 'CONFLICT',
        message: 'A card was created or modified while repair was being computed.',
      };
    }

    // Guard against conflicting Delete + Put on the same logical key.
    const removedGivers = new Set(command.removedOutgoingGiverIds);
    const removedRecipients = new Set(command.removedIncomingRecipientIds);
    const upsertedGivers = new Set(command.upsertedAssignments.map((a) => a.giverId));
    const upsertedRecipients = new Set(command.upsertedAssignments.map((a) => a.recipientId));

    for (const giverId of removedGivers) {
      if (upsertedGivers.has(giverId)) {
        return {
          ok: false,
          reason: 'CONFLICT',
          message: 'Repair plan has conflicting delete and put operations for a giver key.',
        };
      }
    }

    for (const recipientId of removedRecipients) {
      if (upsertedRecipients.has(recipientId)) {
        return {
          ok: false,
          reason: 'CONFLICT',
          message: 'Repair plan has conflicting delete and put operations for a recipient key.',
        };
      }
    }

    // Build complete next state before publishing. Existing `state.cards` is never touched.
    const nextOutgoing = new Map(state.outgoingAssignments);
    const nextIncoming = new Map(state.incomingAssignments);

    for (const giverId of removedGivers) {
      nextOutgoing.delete(giverId);
    }
    for (const recipientId of removedRecipients) {
      nextIncoming.delete(recipientId);
    }
    for (const record of command.upsertedAssignments) {
      const cloned = cloneAssignment(record);
      nextOutgoing.set(cloned.giverId, cloned);
      nextIncoming.set(cloned.recipientId, cloned);
    }

    // Atomic publish.
    state.members.set(command.droppedUserId, {
      ...droppedMember,
      status: 'DROPPED',
    });
    state.outgoingAssignments = nextOutgoing;
    state.incomingAssignments = nextIncoming;
    state.room = {
      ...state.room,
      version: command.nextRoomVersion,
    };

    return { ok: true, roomVersion: state.room.version };
  }

  // -------------------------------------------------------------------------
  // Test-only fixture helpers (NOT part of MatchingRepository)
  // -------------------------------------------------------------------------

  seedRoom(
    room: MatchingRoom,
    members: readonly MatchingMember[],
    exclusions: Exclusions = new Map()
  ): void {
    const memberMap = new Map<UserId, MatchingMember>();
    for (const member of members) {
      memberMap.set(member.userId, cloneMember(member));
    }

    this.rooms.set(room.roomId, {
      room: cloneRoom(room),
      members: memberMap,
      exclusions: cloneExclusions(exclusions),
      outgoingAssignments: new Map(),
      incomingAssignments: new Map(),
      cards: new Map(),
    });
  }

  addMember(roomId: string, member: MatchingMember, bumpVersion = true): void {
    const state = this.rooms.get(roomId);
    if (!state) throw new Error(`Room "${roomId}" does not exist in fixture.`);
    state.members.set(member.userId, cloneMember(member));
    if (bumpVersion) {
      state.room = { ...state.room, version: state.room.version + 1 };
    }
  }

  setMemberStatus(
    roomId: string,
    userId: UserId,
    status: MatchingMember['status'],
    bumpVersion = true
  ): void {
    const state = this.rooms.get(roomId);
    if (!state) throw new Error(`Room "${roomId}" does not exist in fixture.`);
    const member = state.members.get(userId);
    if (!member) throw new Error(`Member "${userId}" does not exist in room "${roomId}".`);
    state.members.set(userId, { ...member, status });
    if (bumpVersion) {
      state.room = { ...state.room, version: state.room.version + 1 };
    }
  }

  /**
   * Simulates Person 1's `saveWishlist` behavior, which updates MEMBER#.wishlist
   * without bumping META.version by default.
   */
  setMemberWishlist(
    roomId: string,
    userId: UserId,
    wishlist: string | null | readonly string[],
    bumpVersion = false
  ): void {
    const state = this.rooms.get(roomId);
    if (!state) throw new Error(`Room "${roomId}" does not exist in fixture.`);
    const member = state.members.get(userId);
    if (!member) throw new Error(`Member "${userId}" does not exist in room "${roomId}".`);

    const rawWishlist = Array.isArray(wishlist) ? wishlist.slice() : undefined;
    const normalized = normalizeWishlist(wishlist);

    state.members.set(userId, {
      ...member,
      wishlist: normalized,
      ...(rawWishlist !== undefined ? { rawWishlist } : { rawWishlist: undefined }),
    });
    if (bumpVersion) {
      state.room = { ...state.room, version: state.room.version + 1 };
    }
  }

  setExclusions(
    roomId: string,
    giverId: UserId,
    excludedUserIds: readonly UserId[],
    bumpVersion = true
  ): void {
    const state = this.rooms.get(roomId);
    if (!state) throw new Error(`Room "${roomId}" does not exist in fixture.`);
    if (excludedUserIds.length === 0) {
      state.exclusions.delete(giverId);
    } else {
      state.exclusions.set(giverId, new Set(excludedUserIds));
    }
    if (bumpVersion) {
      state.room = { ...state.room, version: state.room.version + 1 };
    }
  }

  setCard(roomId: string, card: CardSnapshot): void {
    const state = this.rooms.get(roomId);
    if (!state) throw new Error(`Room "${roomId}" does not exist in fixture.`);
    state.cards.set(card.assignmentId, cloneCard(card));
  }

  getCard(roomId: string, assignmentId: string): CardSnapshot | null {
    const state = this.rooms.get(roomId);
    if (!state) return null;
    const card = state.cards.get(assignmentId);
    return card ? cloneCard(card) : null;
  }

  setRoomPhase(roomId: string, phase: RoomPhase, bumpVersion = true): void {
    const state = this.rooms.get(roomId);
    if (!state) throw new Error(`Room "${roomId}" does not exist in fixture.`);
    state.room = {
      ...state.room,
      phase,
      version: bumpVersion ? state.room.version + 1 : state.room.version,
    };
  }
}
