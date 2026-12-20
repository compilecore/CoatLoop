import type { MemberStatus, RoomPhase, UserId } from '../types';
import type {
  AssignmentRecord,
  CardSnapshot,
  MatchingMember,
  MatchingRoom,
} from './matchingRepository';

export const ROOM_META_SK = 'META';

export function roomPartitionKey(roomId: string): string {
  return `ROOM#${roomId}`;
}

export function memberSortKey(userId: UserId): string {
  return `MEMBER#${userId}`;
}

export function exclusionsSortKey(giverId: UserId): string {
  return `EXCL#${giverId}`;
}

export function outgoingAssignmentSortKey(giverId: UserId): string {
  return `ASSIGN#GIVER#${giverId}`;
}

export function incomingAssignmentSortKey(recipientId: UserId): string {
  return `ASSIGN#RECIPIENT#${recipientId}`;
}

export function cardSortKey(assignmentId: string): string {
  return `CARD#${assignmentId}`;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRoomPhase(value: unknown): value is RoomPhase {
  return value === 'LOBBY' || value === 'DRAWN' || value === 'REVEALED';
}

function isMemberStatus(value: unknown): value is MemberStatus {
  return value === 'ACTIVE' || value === 'DROPPED';
}

/**
 * Explicit boundary normalization between Person 1's stored `wishlist: string[]`
 * and matching/composer's `string | null` representation.
 *
 * - Valid non-empty string entries are trimmed and joined with `, `.
 * - Empty arrays (or arrays with only blank entries) map to `null`.
 * - Legacy string values are trimmed (blank -> `null`).
 * - Person 1's stored `string[]` in DynamoDB is never mutated.
 */
export function normalizeWishlist(raw: unknown): string | null {
  if (Array.isArray(raw)) {
    const cleaned: string[] = [];
    for (const entry of raw) {
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (trimmed.length > 0) {
          cleaned.push(trimmed);
        }
      }
    }
    return cleaned.length > 0 ? cleaned.join(', ') : null;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  return null;
}

/**
 * Returns true when a stored or normalized wishlist contains at least one
 * non-empty meaningful item after trimming whitespace.
 */
export function isWishlistReady(raw: unknown): boolean {
  if (Array.isArray(raw)) {
    return raw.some((entry) => typeof entry === 'string' && entry.trim().length > 0);
  }
  if (typeof raw === 'string') {
    return raw.trim().length > 0;
  }
  return false;
}

export function mapDynamoRoom(item: Record<string, unknown>): MatchingRoom | null {
  const { roomId, hostId, phase, version, revealAt } = item;
  if (
    !isNonEmptyString(roomId) ||
    !isNonEmptyString(hostId) ||
    !isRoomPhase(phase) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0 ||
    !isNonEmptyString(revealAt)
  ) {
    return null;
  }

  return {
    roomId,
    hostId,
    phase,
    version,
    revealAt,
  };
}

export function mapDynamoMember(item: Record<string, unknown>): MatchingMember | null {
  const { userId, displayName, wishlist, status } = item;
  if (
    !isNonEmptyString(userId) ||
    typeof displayName !== 'string' ||
    displayName.trim().length === 0 ||
    !isMemberStatus(status)
  ) {
    return null;
  }

  const rawWishlist =
    Array.isArray(wishlist) && wishlist.every((entry): entry is string => typeof entry === 'string')
      ? wishlist.slice()
      : undefined;

  return {
    userId,
    displayName,
    wishlist: normalizeWishlist(wishlist),
    ...(rawWishlist !== undefined ? { rawWishlist } : {}),
    status,
  };
}

export function mapDynamoExclusions(
  item: Record<string, unknown>
): { giverId: UserId; excludedUserIds: UserId[] } | null {
  const { giverId, excludedUserIds } = item;
  if (!isNonEmptyString(giverId) || !Array.isArray(excludedUserIds)) {
    return null;
  }

  const validIds: UserId[] = [];
  for (const entry of excludedUserIds) {
    if (!isNonEmptyString(entry)) {
      return null;
    }
    validIds.push(entry);
  }

  return {
    giverId,
    excludedUserIds: validIds,
  };
}

export function mapDynamoAssignment(item: Record<string, unknown>): AssignmentRecord | null {
  const {
    assignmentId,
    roomId,
    giverId,
    recipientId,
    reassigned,
    status,
    recipientName,
    recipientWishlist,
  } = item;

  if (status !== undefined && status !== 'ACTIVE') {
    return null;
  }

  if (
    !isNonEmptyString(assignmentId) ||
    !isNonEmptyString(roomId) ||
    !isNonEmptyString(giverId) ||
    !isNonEmptyString(recipientId)
  ) {
    return null;
  }

  return {
    assignmentId,
    roomId,
    giverId,
    recipientId,
    reassigned: typeof reassigned === 'boolean' ? reassigned : false,
    ...(typeof recipientName === 'string' && recipientName.length > 0
      ? { recipientName }
      : {}),
    ...(recipientWishlist === null || typeof recipientWishlist === 'string'
      ? { recipientWishlist }
      : {}),
  };
}

export function mapDynamoCardSnapshot(item: Record<string, unknown>): CardSnapshot | null {
  const { assignmentId, status, version } = item;
  if (
    !isNonEmptyString(assignmentId) ||
    (status !== 'DRAFT' && status !== 'SEALED') ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0
  ) {
    return null;
  }

  return {
    assignmentId,
    status,
    version,
  };
}

export function buildOutgoingAssignmentItem(record: AssignmentRecord): Record<string, unknown> {
  return {
    PK: roomPartitionKey(record.roomId),
    SK: outgoingAssignmentSortKey(record.giverId),
    assignmentId: record.assignmentId,
    roomId: record.roomId,
    giverId: record.giverId,
    recipientId: record.recipientId,
    status: 'ACTIVE',
    reassigned: record.reassigned,
    ...(record.recipientName !== undefined ? { recipientName: record.recipientName } : {}),
    ...(record.recipientWishlist !== undefined
      ? { recipientWishlist: record.recipientWishlist }
      : {}),
  };
}

export function buildIncomingAssignmentItem(record: AssignmentRecord): Record<string, unknown> {
  return {
    PK: roomPartitionKey(record.roomId),
    SK: incomingAssignmentSortKey(record.recipientId),
    assignmentId: record.assignmentId,
    roomId: record.roomId,
    giverId: record.giverId,
    recipientId: record.recipientId,
    status: 'ACTIVE',
  };
}
