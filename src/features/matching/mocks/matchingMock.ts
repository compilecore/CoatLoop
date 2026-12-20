import type { MatchingMember, RecipientAssignment, RepairOutcome } from '../types';

export const MOCK_ROOM_ID = 'room-winter-2026';
export const MOCK_ROOM_NAME = 'Winter Hostel Exchange';
export const MOCK_BUDGET_INR = 500;
export const MOCK_DIGITAL_ONLY_BUDGET = 0;
export const MOCK_REVEAL_AT = '2026-12-25T18:00:00.000Z';

export const MOCK_CURRENT_USER: MatchingMember = {
  userId: 'user-meera',
  displayName: 'Meera',
  status: 'ACTIVE',
  wishlistReady: true,
};

export const MOCK_WAITING_MEMBERS: readonly MatchingMember[] = [
  MOCK_CURRENT_USER,
  { userId: 'user-alex', displayName: 'Alex', status: 'ACTIVE', wishlistReady: true },
  { userId: 'user-arjun', displayName: 'Arjun', status: 'ACTIVE', wishlistReady: true },
  { userId: 'user-maya', displayName: 'Maya', status: 'ACTIVE', wishlistReady: false },
  { userId: 'user-rohan', displayName: 'Rohan', status: 'ACTIVE', wishlistReady: false },
  { userId: 'user-dev', displayName: 'Dev', status: 'DROPPED', wishlistReady: false },
];

export const MOCK_READY_MEMBERS: readonly MatchingMember[] = MOCK_WAITING_MEMBERS.map((m) =>
  m.status === 'ACTIVE' ? { ...m, wishlistReady: true } : m
);

export const MOCK_ASSIGNMENT: RecipientAssignment = {
  assignmentId: 'mock-assign-meera-alex',
  giverId: MOCK_CURRENT_USER.userId,
  recipientId: 'user-alex',
  recipientName: 'Alex',
  recipientWishlist: 'Filter coffee beans, handwritten postcards, Polaroid film',
  reassigned: false,
};

export const MOCK_DIGITAL_ASSIGNMENT: RecipientAssignment = {
  assignmentId: 'mock-assign-meera-arjun-digital',
  giverId: MOCK_CURRENT_USER.userId,
  recipientId: 'user-arjun',
  recipientName: 'Arjun',
  recipientWishlist: null,
  reassigned: false,
};

export const MOCK_REASSIGNED_ASSIGNMENT: RecipientAssignment = {
  assignmentId: 'mock-assign-meera-maya-v2',
  giverId: MOCK_CURRENT_USER.userId,
  recipientId: 'user-maya',
  recipientName: 'Maya',
  recipientWishlist: ['Hand-knit scarf', 'Warm cinnamon tea'],
  reassigned: true,
};

export const MOCK_REPAIR_OUTCOMES: Readonly<Record<RepairOutcome['kind'], RepairOutcome>> = {
  success: {
    kind: 'success',
    preservedCount: 3,
    changedCount: 1,
  },
  consent_required: {
    kind: 'consent_required',
    preservedCount: 2,
    changedCount: 2,
    affectedSealedCount: 1,
  },
  impossible: {
    kind: 'impossible',
    reason: 'No valid reassignment exists for the remaining active participants.',
  },
};
