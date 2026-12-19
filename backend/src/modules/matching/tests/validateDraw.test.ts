import { describe, expect, it } from 'vitest';
import { validateDraw } from '../algorithms/validateDraw';
import type { AssignmentPair, Exclusions, Member } from '../types';

const BASE_MEMBERS: readonly Member[] = [
  { userId: 'alice', status: 'ACTIVE' },
  { userId: 'bob', status: 'ACTIVE' },
  { userId: 'carol', status: 'ACTIVE' },
  { userId: 'dave', status: 'DROPPED' },
];

const BASE_EXCLUSIONS: Exclusions = new Map([['alice', new Set(['bob'])]]);

const VALID_ASSIGNMENTS: readonly AssignmentPair[] = [
  { giverId: 'alice', recipientId: 'carol' },
  { giverId: 'bob', recipientId: 'alice' },
  { giverId: 'carol', recipientId: 'bob' },
];

function collectCodes(
  assignments: readonly AssignmentPair[],
  members: readonly Member[] = BASE_MEMBERS,
  exclusions: Exclusions = BASE_EXCLUSIONS
): string[] {
  const result = validateDraw(members, exclusions, assignments);
  if (result.valid) return [];
  return result.issues.map((issue) => issue.code);
}

describe('validateDraw', () => {
  it('accepts a valid matching', () => {
    expect(validateDraw(BASE_MEMBERS, BASE_EXCLUSIONS, VALID_ASSIGNMENTS)).toEqual({
      valid: true,
    });
  });

  it('detects duplicate recipient', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'alice', recipientId: 'carol' },
      { giverId: 'bob', recipientId: 'carol' },
      { giverId: 'carol', recipientId: 'bob' },
    ];
    expect(collectCodes(corrupted)).toContain('DUPLICATE_RECIPIENT');
  });

  it('detects duplicate giver', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'alice', recipientId: 'carol' },
      { giverId: 'alice', recipientId: 'bob' },
      { giverId: 'carol', recipientId: 'alice' },
    ];
    const codes = collectCodes(corrupted);
    expect(codes).toContain('DUPLICATE_GIVER');
    expect(codes).toContain('MISSING_GIVER');
  });

  it('detects missing giver and count mismatch', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'alice', recipientId: 'carol' },
      { giverId: 'bob', recipientId: 'alice' },
    ];
    const codes = collectCodes(corrupted);
    expect(codes).toContain('COUNT_MISMATCH');
    expect(codes).toContain('MISSING_GIVER');
  });

  it('detects unknown giver and unknown recipient', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'mallory', recipientId: 'carol' },
      { giverId: 'bob', recipientId: 'eve' },
      { giverId: 'carol', recipientId: 'bob' },
    ];
    const codes = collectCodes(corrupted);
    expect(codes).toContain('UNKNOWN_GIVER');
    expect(codes).toContain('UNKNOWN_RECIPIENT');
  });

  it('detects self-assignment', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'alice', recipientId: 'alice' },
      { giverId: 'bob', recipientId: 'carol' },
      { giverId: 'carol', recipientId: 'bob' },
    ];
    expect(collectCodes(corrupted)).toContain('SELF_ASSIGNMENT');
  });

  it('detects directed exclusion violation without leaking IDs in messages', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'alice', recipientId: 'bob' },
      { giverId: 'bob', recipientId: 'carol' },
      { giverId: 'carol', recipientId: 'alice' },
    ];
    const result = validateDraw(BASE_MEMBERS, BASE_EXCLUSIONS, corrupted);
    expect(result.valid).toBe(false);
    if (result.valid) return;

    expect(result.issues.map((i) => i.code)).toContain('EXCLUDED_ASSIGNMENT');
    const combinedMessages = result.issues.map((i) => i.message).join(' ');
    expect(combinedMessages).not.toContain('alice');
    expect(combinedMessages).not.toContain('bob');
    expect(combinedMessages).not.toContain('carol');
  });

  it('detects dropped participant as giver or recipient', () => {
    const corrupted: AssignmentPair[] = [
      { giverId: 'dave', recipientId: 'carol' },
      { giverId: 'bob', recipientId: 'dave' },
      { giverId: 'carol', recipientId: 'bob' },
    ];
    const codes = collectCodes(corrupted);
    expect(codes).toContain('DROPPED_GIVER');
    expect(codes).toContain('DROPPED_RECIPIENT');
  });

  it('reports INVALID_INPUT when roster itself is invalid', () => {
    const codes = collectCodes([], [{ userId: 'only-one', status: 'ACTIVE' }], new Map());
    expect(codes).toEqual(['INVALID_INPUT']);
  });
});
