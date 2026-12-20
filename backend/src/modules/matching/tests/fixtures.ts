import { InMemoryMatchingRepository } from '../repositories/inMemoryMatchingRepository';
import type { MatchingMember, MatchingRoom } from '../repositories/matchingRepository';
import { MatchingService } from '../services/matchingService';
import type { Exclusions, RandomIntFn } from '../types';

export const ROOM_ID = 'room-winter-2026';
export const OTHER_ROOM_ID = 'room-spring-2027';

export const SIX_MEMBERS: readonly MatchingMember[] = [
  {
    userId: 'u-ananya',
    displayName: 'Ananya',
    wishlist: 'Books, Dark chocolate',
    rawWishlist: ['Books', 'Dark chocolate'],
    status: 'ACTIVE',
  },
  {
    userId: 'u-bharat',
    displayName: 'Bharat',
    wishlist: 'Postcards',
    rawWishlist: ['Postcards'],
    status: 'ACTIVE',
  },
  {
    userId: 'u-claire',
    displayName: 'Claire',
    wishlist: 'Filter coffee',
    rawWishlist: ['Filter coffee'],
    status: 'ACTIVE',
  },
  {
    userId: 'u-dev',
    displayName: 'Dev',
    wishlist: 'Polaroid film',
    rawWishlist: ['Polaroid film'],
    status: 'ACTIVE',
  },
  {
    userId: 'u-elena',
    displayName: 'Elena',
    wishlist: 'Wool socks',
    rawWishlist: ['Wool socks'],
    status: 'ACTIVE',
  },
  {
    userId: 'u-farhan',
    displayName: 'Farhan',
    wishlist: 'Sketchbook',
    rawWishlist: ['Sketchbook'],
    status: 'ACTIVE',
  },
];

export const FOUR_MEMBERS: readonly MatchingMember[] = SIX_MEMBERS.slice(0, 4);

export const HOST_USER_ID = 'u-ananya';

export const FIXED_NOW = new Date('2026-12-20T10:00:00.000Z');

/**
 * Identity randomInt keeps Fisher-Yates order unchanged so test draws are deterministic.
 */
export const IDENTITY_RANDOM_INT: RandomIntFn = (maxExclusive) => maxExclusive - 1;

export function createIdCounter(prefix = 'assign'): () => string {
  let counter = 0;
  return () => `${prefix}-${++counter}`;
}

export function createLobbyRoom(
  roomId = ROOM_ID,
  hostId = HOST_USER_ID,
  version = 1
): MatchingRoom {
  return {
    roomId,
    hostId,
    phase: 'LOBBY',
    version,
    revealAt: '2026-12-25T18:00:00.000Z',
  };
}

export function createMatchingHarness(options?: {
  members?: readonly MatchingMember[];
  exclusions?: Exclusions;
  room?: MatchingRoom;
  maxRoomParticipants?: number;
}) {
  const repo = new InMemoryMatchingRepository();
  const room = options?.room ?? createLobbyRoom();
  const members = options?.members ?? SIX_MEMBERS;
  const exclusions = options?.exclusions ?? new Map();

  repo.seedRoom(room, members, exclusions);

  const service = new MatchingService({
    repo,
    generateAssignmentId: createIdCounter(),
    now: () => FIXED_NOW,
    randomInt: IDENTITY_RANDOM_INT,
    maxRoomParticipants: options?.maxRoomParticipants,
  });

  return { repo, service, room };
}
