import { randomUUID } from 'node:crypto';
import { isValidMemberId } from '../algorithms/buildGraph';
import { createDraw } from '../algorithms/createDraw';
import { repairDraw, toRepairSummary } from '../algorithms/repairDraw';
import { validateDraw } from '../algorithms/validateDraw';
import { isWishlistReady } from '../repositories/dynamoMappers';
import type {
  ActiveAssignmentView,
  AssignmentRecord,
  ExpectedCardState,
  ExpectedMemberState,
  MatchingRepository,
  MatchingSnapshot,
} from '../repositories/matchingRepository';
import { resolveCardStatus } from '../repositories/matchingRepository';
import type {
  Exclusions,
  ExistingAssignment,
  RandomIntFn,
  RepairErrorCode,
  RepairSummary,
  RoomPhase,
  UserId,
} from '../types';

/**
 * Normal product matching and dropout repair always run on an unrestricted
 * participant graph (no personal exclusions), while keeping the generic algorithm
 * library extensible.
 */
const UNRESTRICTED_EXCLUSIONS: Exclusions = new Map();

/**
 * Trusted authentication context supplied by server-side auth middleware
 * (Cognito JWT verification owned by Person 1). Never construct this from
 * client-supplied request body fields or unverified tokens.
 */
export interface AuthContext {
  readonly userId: UserId;
}

export interface MatchingServiceDeps {
  readonly repo: MatchingRepository;
  readonly generateAssignmentId?: () => string;
  readonly now?: () => Date;
  readonly randomInt?: RandomIntFn;
  /** Optional configurable MVP cap on initial draw size. Undefined imposes no cap. */
  readonly maxRoomParticipants?: number;
}

export interface ServiceSuccess<T> {
  readonly ok: true;
  readonly data: T;
}

export interface ServiceFailure {
  readonly ok: false;
  readonly statusCode: number;
  readonly code: string;
  readonly message: string;
  readonly requiresConsent?: boolean;
  readonly readyCount?: number;
  readonly totalCount?: number;
  readonly pendingCount?: number;
}

export type ServiceResult<T> = ServiceSuccess<T> | ServiceFailure;

export interface SaveExclusionsOutput {
  readonly success: true;
  readonly excludedCount: number;
}

export interface StartDrawOutput {
  readonly success: true;
  readonly participantCount: number;
  readonly phase: RoomPhase;
}

export interface MyDrawOutput {
  readonly assignmentId: string;
  readonly recipient: {
    readonly displayName: string;
    readonly wishlist: string | null;
  };
  readonly reassigned: boolean;
}

export interface RepairOutput extends RepairSummary {
  readonly success: true;
}

const MAX_ID_ATTEMPTS = 10;

function ok<T>(data: T): ServiceSuccess<T> {
  return { ok: true, data };
}

function fail(
  statusCode: number,
  code: string,
  message: string,
  requiresConsent?: boolean
): ServiceFailure {
  if (requiresConsent !== undefined) {
    return { ok: false, statusCode, code, message, requiresConsent };
  }
  return { ok: false, statusCode, code, message };
}

function authorizeBase(
  auth: AuthContext | null | undefined,
  roomId: string
): ServiceFailure | null {
  if (!auth || !isValidMemberId(auth.userId)) {
    return fail(401, 'UNAUTHENTICATED', 'Authentication is required.');
  }
  if (!isValidMemberId(roomId)) {
    return fail(400, 'INVALID_ROOM_ID', 'A valid roomId is required.');
  }
  return null;
}

function authorizeMember(
  snapshot: MatchingSnapshot,
  userId: UserId,
  requireHost: boolean
): ServiceFailure | null {
  const member = snapshot.members.find((m) => m.userId === userId);
  if (!member) {
    return fail(403, 'NOT_A_MEMBER', 'You are not a member of this room.');
  }
  if (member.status !== 'ACTIVE') {
    return fail(403, 'INACTIVE_MEMBER', 'Dropped participants cannot access this room.');
  }
  if (requireHost && snapshot.room.hostId !== userId) {
    return fail(403, 'HOST_ONLY', 'Only the room host can perform this action.');
  }
  return null;
}

function mapRepairError(code: RepairErrorCode, message: string): ServiceFailure {
  switch (code) {
    case 'SEALED_CONSENT_REQUIRED':
      return fail(
        409,
        'SEALED_CONSENT_REQUIRED',
        'Repair requires consent from affected gift authors.',
        true
      );
    case 'DROPPED_MEMBER_NOT_FOUND':
      return fail(404, code, message);
    case 'INVALID_EXISTING_ASSIGNMENTS':
    case 'INVALID_EXCLUSION':
      return fail(400, code, message);
    case 'INVALID_ROOM_PHASE':
    case 'MEMBER_ALREADY_DROPPED':
    case 'INSUFFICIENT_MEMBERS':
    case 'ROOM_SIZE_EXCEEDED':
    case 'NO_VALID_REPAIR':
    case 'ASSIGNMENT_ID_COLLISION':
      return fail(409, code, message);
  }
}

export class MatchingService {
  private readonly repo: MatchingRepository;
  private readonly generateAssignmentId: () => string;
  private readonly now: () => Date;
  private readonly randomInt?: RandomIntFn;
  private readonly maxRoomParticipants?: number;

  constructor(deps: MatchingServiceDeps) {
    this.repo = deps.repo;
    this.generateAssignmentId = deps.generateAssignmentId ?? randomUUID;
    this.now = deps.now ?? (() => new Date());
    this.randomInt = deps.randomInt;
    this.maxRoomParticipants = deps.maxRoomParticipants;
  }

  /**
   * PUT /rooms/{id}/me/exclusions (Deprecated)
   * Personal exclusions are no longer part of the product scope.
   * Authenticates the caller and rejects with 410 Gone without persistence writes.
   */
  async saveExclusions(input: {
    auth: AuthContext | null | undefined;
    roomId: string;
    excludedUserIds?: readonly string[];
  }): Promise<ServiceResult<SaveExclusionsOutput>> {
    const authError = authorizeBase(input.auth, input.roomId);
    if (authError) return authError;

    return fail(
      410,
      'PERSONAL_EXCLUSIONS_DISABLED',
      'Personal exclusions are no longer supported.'
    );
  }

  /**
   * POST /rooms/{id}/draw
   * Host-only atomic initial draw and transition from LOBBY to DRAWN.
   */
  async startDraw(input: {
    auth: AuthContext | null | undefined;
    roomId: string;
  }): Promise<ServiceResult<StartDrawOutput>> {
    const authError = authorizeBase(input.auth, input.roomId);
    if (authError) return authError;
    const callerId = input.auth!.userId;

    const snapshot = await this.repo.getMatchingSnapshot(input.roomId);
    if (!snapshot) {
      return fail(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }

    const hostError = authorizeMember(snapshot, callerId, true);
    if (hostError) return hostError;

    if (snapshot.room.phase !== 'LOBBY') {
      return fail(
        409,
        'INVALID_ROOM_PHASE',
        'Draw can only be started while the room is in the LOBBY phase.'
      );
    }

    const activeMembers = snapshot.members.filter((m) => m.status === 'ACTIVE');
    const activeMemberIds = activeMembers.map((m) => m.userId);

    if (activeMemberIds.length < 2) {
      return fail(
        409,
        'INSUFFICIENT_MEMBERS',
        'At least two active participants are required to create a draw.'
      );
    }

    if (
      this.maxRoomParticipants !== undefined &&
      activeMemberIds.length > this.maxRoomParticipants
    ) {
      return fail(
        409,
        'ROOM_SIZE_EXCEEDED',
        `Room exceeds the configured maximum of ${this.maxRoomParticipants} active participants.`
      );
    }

    // Enforce wishlist readiness for every active participant (including host)
    // before invoking the matching algorithm or minting IDs.
    let readyCount = 0;
    for (const member of activeMembers) {
      const sourceWishlist =
        member.rawWishlist !== undefined ? member.rawWishlist : member.wishlist;
      if (isWishlistReady(sourceWishlist)) {
        readyCount += 1;
      }
    }
    const totalCount = activeMembers.length;
    const pendingCount = totalCount - readyCount;

    if (pendingCount > 0) {
      return {
        ok: false,
        statusCode: 409,
        code: 'WISHLISTS_PENDING',
        message:
          pendingCount === 1
            ? 'Waiting for 1 participant to complete their wishlist.'
            : `Waiting for ${pendingCount} participants to complete their wishlists.`,
        readyCount,
        totalCount,
        pendingCount,
      };
    }

    const drawResult = createDraw(snapshot.members, UNRESTRICTED_EXCLUSIONS, {
      randomInt: this.randomInt,
    });
    if (!drawResult.success) {
      const statusCode =
        drawResult.code === 'INSUFFICIENT_MEMBERS' || drawResult.code === 'NO_VALID_MATCHING'
          ? 409
          : 400;
      return fail(statusCode, drawResult.code, drawResult.message);
    }

    const validation = validateDraw(
      snapshot.members,
      UNRESTRICTED_EXCLUSIONS,
      drawResult.assignments
    );
    if (!validation.valid) {
      return fail(500, 'DRAW_VALIDATION_FAILED', 'Generated draw failed verification.');
    }

    const memberById = new Map(snapshot.members.map((m) => [m.userId, m]));
    const expectedMembers: ExpectedMemberState[] = activeMembers.map((m) => ({
      userId: m.userId,
      wishlist: m.wishlist,
      ...(m.rawWishlist !== undefined ? { rawWishlist: m.rawWishlist } : {}),
    }));

    // Mint unique assignment IDs for every pair before the atomic commit.
    const usedIds = new Set<string>();
    const records: AssignmentRecord[] = [];

    for (const pair of drawResult.assignments) {
      let assignmentId: string | null = null;
      for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
        const candidate = this.generateAssignmentId();
        if (isValidMemberId(candidate) && !usedIds.has(candidate)) {
          assignmentId = candidate;
          break;
        }
      }
      if (assignmentId === null) {
        return fail(409, 'ASSIGNMENT_ID_COLLISION', 'Could not generate a unique assignment ID.');
      }
      usedIds.add(assignmentId);
      const recipient = memberById.get(pair.recipientId);
      records.push({
        assignmentId,
        roomId: input.roomId,
        giverId: pair.giverId,
        recipientId: pair.recipientId,
        reassigned: false,
        recipientName: recipient?.displayName,
        recipientWishlist: recipient?.wishlist ?? null,
      });
    }

    const commit = await this.repo.commitDraw({
      roomId: input.roomId,
      expectedRoomPhase: 'LOBBY',
      expectedRoomVersion: snapshot.room.version,
      nextRoomVersion: snapshot.room.version + 1,
      expectedMemberCount: activeMemberIds.length,
      expectedActiveMemberIds: activeMemberIds,
      expectedMembers,
      expectedExclusions: UNRESTRICTED_EXCLUSIONS,
      assignments: records,
      drawnAt: this.now().toISOString(),
    });

    if (!commit.ok) {
      return fail(
        commit.reason === 'NOT_FOUND' ? 404 : 409,
        commit.reason === 'NOT_FOUND' ? 'ROOM_NOT_FOUND' : 'VERSION_CONFLICT',
        commit.message
      );
    }

    return ok({
      success: true,
      participantCount: records.length,
      phase: 'DRAWN',
    });
  }

  /**
   * GET /rooms/{id}/me/draw
   * Returns ONLY the authenticated participant's current recipient.
   * Note: Post-reveal incoming sender identity is intentionally owned by Person 4.
   */
  async getMyDraw(input: {
    auth: AuthContext | null | undefined;
    roomId: string;
  }): Promise<ServiceResult<MyDrawOutput>> {
    const authError = authorizeBase(input.auth, input.roomId);
    if (authError) return authError;
    const callerId = input.auth!.userId;

    const room = await this.repo.getRoom(input.roomId);
    if (!room) {
      return fail(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }

    const member = await this.repo.getMember(input.roomId, callerId);
    if (!member) {
      return fail(403, 'NOT_A_MEMBER', 'You are not a member of this room.');
    }
    if (member.status !== 'ACTIVE') {
      return fail(403, 'INACTIVE_MEMBER', 'Dropped participants cannot access this room.');
    }

    if (room.phase === 'LOBBY') {
      return fail(409, 'INVALID_ROOM_PHASE', 'Names have not been drawn yet.');
    }

    const assignment = await this.repo.getActiveAssignment(input.roomId, callerId);
    if (!assignment) {
      return fail(404, 'ASSIGNMENT_NOT_FOUND', 'No active assignment was found.');
    }

    const recipient = await this.repo.getMember(input.roomId, assignment.recipientId);
    if (!recipient) {
      return fail(404, 'RECIPIENT_NOT_FOUND', 'Assigned recipient was not found.');
    }

    return ok({
      assignmentId: assignment.assignmentId,
      recipient: {
        displayName: recipient.displayName,
        wishlist: recipient.wishlist,
      },
      reassigned: assignment.reassigned,
    });
  }

  /**
   * POST /rooms/{id}/repair
   * Host-only minimum-disruption dropout repair with optimistic concurrency
   * and strict sealed-card protection.
   */
  async repairAssignments(input: {
    auth: AuthContext | null | undefined;
    roomId: string;
    droppedUserId: string;
    expectedVersion?: number;
  }): Promise<ServiceResult<RepairOutput>> {
    const authError = authorizeBase(input.auth, input.roomId);
    if (authError) return authError;
    const callerId = input.auth!.userId;

    if (!isValidMemberId(input.droppedUserId)) {
      return fail(400, 'INVALID_DROPPED_USER_ID', 'A valid droppedUserId is required.');
    }

    const snapshot = await this.repo.getMatchingSnapshot(input.roomId);
    if (!snapshot) {
      return fail(404, 'ROOM_NOT_FOUND', 'Room not found.');
    }

    const hostError = authorizeMember(snapshot, callerId, true);
    if (hostError) return hostError;

    if (snapshot.room.phase !== 'DRAWN') {
      return fail(
        409,
        'INVALID_ROOM_PHASE',
        'Dropout repair is only permitted while the room is in the DRAWN phase.'
      );
    }

    if (
      input.expectedVersion !== undefined &&
      snapshot.room.version !== input.expectedVersion
    ) {
      return fail(
        409,
        'VERSION_CONFLICT',
        'Room version is stale. Refresh and try again.'
      );
    }

    const targetMember = snapshot.members.find((m) => m.userId === input.droppedUserId);
    if (!targetMember) {
      return fail(404, 'DROPPED_MEMBER_NOT_FOUND', 'Dropped participant was not found.');
    }
    if (targetMember.status !== 'ACTIVE') {
      return fail(
        409,
        'MEMBER_ALREADY_DROPPED',
        'Participant has already dropped out of this room.'
      );
    }

    const activeMemberIds = snapshot.members
      .filter((m) => m.status === 'ACTIVE')
      .map((m) => m.userId);

    const existingAssignments: ExistingAssignment[] = [];
    const existingRecordByGiver = new Map<UserId, AssignmentRecord>();
    const expectedCardStates: ExpectedCardState[] = [];
    const expectedAssignmentIds: string[] = [];

    for (const record of snapshot.assignments) {
      existingRecordByGiver.set(record.giverId, record);
      expectedAssignmentIds.push(record.assignmentId);

      const card = snapshot.cardsByAssignmentId.get(record.assignmentId);
      existingAssignments.push({
        assignmentId: record.assignmentId,
        giverId: record.giverId,
        recipientId: record.recipientId,
        cardStatus: resolveCardStatus(card),
      });

      if (card) {
        expectedCardStates.push({
          assignmentId: record.assignmentId,
          exists: true,
          status: card.status,
          version: card.version,
        });
      } else {
        expectedCardStates.push({
          assignmentId: record.assignmentId,
          exists: false,
        });
      }
    }

    const repair = repairDraw(
      {
        members: snapshot.members,
        exclusions: UNRESTRICTED_EXCLUSIONS,
        assignments: existingAssignments,
        droppedUserId: input.droppedUserId,
        roomPhase: snapshot.room.phase,
      },
      { generateAssignmentId: this.generateAssignmentId }
    );

    if (!repair.success) {
      return mapRepairError(repair.code, repair.message);
    }

    // Build final surviving assignment records; preserve `reassigned` for unchanged givers.
    const memberById = new Map(snapshot.members.map((m) => [m.userId, m]));
    const upsertedAssignments: AssignmentRecord[] = repair.assignments.map((item) => {
      const prior = existingRecordByGiver.get(item.giverId);
      const changed = !prior || prior.recipientId !== item.recipientId;
      const recipient = memberById.get(item.recipientId);
      return {
        assignmentId: item.assignmentId,
        roomId: input.roomId,
        giverId: item.giverId,
        recipientId: item.recipientId,
        reassigned: changed ? true : prior.reassigned,
        recipientName: recipient?.displayName,
        recipientWishlist: recipient?.wishlist ?? null,
      };
    });

    const commit = await this.repo.commitRepair({
      roomId: input.roomId,
      droppedUserId: input.droppedUserId,
      expectedRoomPhase: 'DRAWN',
      expectedRoomVersion: snapshot.room.version,
      nextRoomVersion: snapshot.room.version + 1,
      expectedMemberCount: activeMemberIds.length,
      expectedActiveMemberIds: activeMemberIds,
      expectedExclusions: UNRESTRICTED_EXCLUSIONS,
      expectedAssignmentIds,
      expectedExistingAssignments: snapshot.assignments.map((a) => ({
        assignmentId: a.assignmentId,
        giverId: a.giverId,
        recipientId: a.recipientId,
      })),
      expectedCardStates,
      removedOutgoingGiverIds: [input.droppedUserId],
      removedIncomingRecipientIds: [input.droppedUserId],
      upsertedAssignments,
      repairedAt: this.now().toISOString(),
    });

    if (!commit.ok) {
      return fail(
        commit.reason === 'NOT_FOUND' ? 404 : 409,
        commit.reason === 'NOT_FOUND' ? 'ROOM_NOT_FOUND' : 'VERSION_CONFLICT',
        commit.message
      );
    }

    return ok({
      success: true,
      ...toRepairSummary(repair),
    });
  }

  /**
   * Trusted server-side lookup compatible with Person 3's
   * ComposerRepository.getActiveAssignment(roomId, giverId).
   * Never returns superseded assignments or assignments for dropped users.
   */
  async getActiveAssignment(
    roomId: string,
    giverId: UserId
  ): Promise<ActiveAssignmentView | null> {
    if (!isValidMemberId(roomId) || !isValidMemberId(giverId)) {
      return null;
    }

    const assignment = await this.repo.getActiveAssignment(roomId, giverId);
    if (!assignment) {
      return null;
    }

    const recipient = await this.repo.getMember(roomId, assignment.recipientId);
    if (!recipient || recipient.status !== 'ACTIVE') {
      return null;
    }

    return {
      assignmentId: assignment.assignmentId,
      giverId: assignment.giverId,
      recipientId: assignment.recipientId,
      recipientName: recipient.displayName,
      recipientWishlist: recipient.wishlist,
    };
  }
}
