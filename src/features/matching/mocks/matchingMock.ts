import type { MatchingMember, RecipientAssignment, RepairOutcome } from '../types';

export const MOCK_ROOM_ID = 'room-winter-2026';

export const MOCK_CURRENT_USER: MatchingMember = {
  userId: 'user-meera',
  displayName: 'Meera',
  status: 'ACTIVE',
};

export const MOCK_MEMBERS: readonly MatchingMember[] = [
  MOCK_CURRENT_USER,
  { userId: 'user-alex', displayName: 'Alex', status: 'ACTIVE' },
  { userId: 'user-arjun', displayName: 'Arjun', status: 'ACTIVE' },
  { userId: 'user-maya', displayName: 'Maya', status: 'ACTIVE' },
  { userId: 'user-rohan', displayName: 'Rohan', status: 'ACTIVE' },
  { userId: 'user-dev', displayName: 'Dev', status: 'DROPPED' },
];

export const MOCK_INITIAL_EXCLUSIONS: readonly string[] = ['user-rohan'];

export const MOCK_ASSIGNMENT: RecipientAssignment = {
  assignmentId: 'mock-assign-meera-alex',
  giverId: MOCK_CURRENT_USER.userId,
  recipientId: 'user-alex',
  recipientName: 'Alex',
  recipientWishlist:
    'Filter coffee beans, handwritten postcards, and grainy photos from our hostel terrace.',
  reassigned: false,
};

export const MOCK_REASSIGNED_ASSIGNMENT: RecipientAssignment = {
  assignmentId: 'mock-assign-meera-maya-v2',
  giverId: MOCK_CURRENT_USER.userId,
  recipientId: 'user-maya',
  recipientName: 'Maya',
  recipientWishlist: null,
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
    reason:
      'No valid reassignment exists without violating an exclusion. Ask the group to review preferences before trying again.',
  },
};
