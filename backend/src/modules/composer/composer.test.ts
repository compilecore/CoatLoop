import { describe, expect, it } from 'vitest';
import { createUploadUrl, getDraft, saveDraft, sealCard } from './handlers';
import type {
  ActiveAssignment,
  CardRecord,
  ComposerDeps,
  ComposerRepository,
  MediaStorage,
  ObjectMetadata,
} from './types';
import { validatePhotoFile } from '../../../../src/features/composer/prompts';

function createTestDeps(initialAssignment: ActiveAssignment | null) {
  let assignment = initialAssignment;
  const cards = new Map<string, CardRecord>();
  const objects = new Map<string, ObjectMetadata>();
  let idCounter = 0;

  const repo: ComposerRepository = {
    async getActiveAssignment(roomId, giverId) {
      if (!assignment || assignment.giverId !== giverId || roomId !== 'room-1') return null;
      return assignment;
    },
    async getCard(roomId, assignmentId) {
      return cards.get(`${roomId}#${assignmentId}`) ?? null;
    },
    async putDraftConditional(card, expectedVersion) {
      const key = `${card.roomId}#${card.assignmentId}`;
      const current = cards.get(key);
      if (current?.status === 'SEALED') return false;
      if ((current?.version ?? 0) !== expectedVersion) return false;
      cards.set(key, { ...card });
      return true;
    },
    async sealCardConditional(card, expectedVersion) {
      const key = `${card.roomId}#${card.assignmentId}`;
      const current = cards.get(key);
      if (!current || current.status !== 'DRAFT' || current.version !== expectedVersion) {
        return false;
      }
      cards.set(key, { ...card });
      return true;
    },
  };

  const storage: MediaStorage = {
    async createPresignedPutUrl(objectKey) {
      return `https://s3.example.com/put/${objectKey}?sig=fake`;
    },
    async createPresignedGetUrl(objectKey) {
      return `https://s3.example.com/get/${objectKey}?sig=fake`;
    },
    async headObject(objectKey) {
      return objects.get(objectKey) ?? null;
    },
  };

  const deps: ComposerDeps = {
    repo,
    storage,
    now: () => new Date('2026-12-20T12:00:00.000Z'),
    uuid: () => `uuid-${++idCounter}`,
  };

  return {
    deps,
    cards,
    objects,
    setAssignment(next: ActiveAssignment | null) {
      assignment = next;
    },
  };
}

const ALICE_TO_BOB: ActiveAssignment = {
  assignmentId: 'assign-alice-bob',
  giverId: 'alice',
  recipientId: 'bob',
  recipientName: 'Bob',
  recipientWishlist: 'Coffee and postcards',
};

describe('Task 3 — Composer handlers & validation', () => {
  it('returns a blank draft first, then restores saved draft after reload', async () => {
    const { deps } = createTestDeps(ALICE_TO_BOB);

    const first = await getDraft({ roomId: 'room-1', userId: 'alice' }, deps);
    expect(first.statusCode).toBe(200);
    expect((first.body as { card: CardRecord }).card.title).toBe('');
    expect((first.body as { card: CardRecord }).card.version).toBe(0);

    const saved = await saveDraft(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          title: 'Missed bus evening',
          letter: 'You waited in the rain with me for 40 minutes.',
          promptUsed: 'A moment I wish we could relive.',
        },
      },
      deps
    );
    expect(saved.statusCode).toBe(200);

    // Simulate page refresh calling GET /me/draft again
    const restored = await getDraft({ roomId: 'room-1', userId: 'alice' }, deps);
    const restoredCard = (restored.body as { card: CardRecord }).card;
    expect(restoredCard.title).toBe('Missed bus evening');
    expect(restoredCard.letter).toContain('40 minutes');
    expect(restoredCard.version).toBe(1);
  });

  it('rejects invalid file types and oversized photos (client + server)', async () => {
    // Client-side validation helper
    expect(validatePhotoFile({ type: 'application/pdf', size: 1024 })).toMatch(/JPEG, PNG, or WebP/);
    expect(validatePhotoFile({ type: 'image/jpeg', size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
    expect(validatePhotoFile({ type: 'image/webp', size: 120_000 })).toBeNull();

    // Server-side validation on POST /me/upload
    const { deps } = createTestDeps(ALICE_TO_BOB);
    const badType = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'photo',
          contentType: 'application/pdf',
          sizeBytes: 2048,
        },
      },
      deps
    );
    expect(badType.statusCode).toBe(400);

    const tooLarge = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'photo',
          contentType: 'image/png',
          sizeBytes: 5 * 1024 * 1024 + 1,
        },
      },
      deps
    );
    expect(tooLarge.statusCode).toBe(400);
  });

  it('preserves letter text when an upload URL succeeds but the photo fails to reach S3, and blocks sealing', async () => {
    const { deps, objects } = createTestDeps(ALICE_TO_BOB);

    await saveDraft(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          title: 'Hostel terrace tea',
          letter: 'Still my favorite winter evening.',
        },
      },
      deps
    );

    const upload = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'photo',
          contentType: 'image/jpeg',
          sizeBytes: 500_000,
        },
      },
      deps
    );
    expect(upload.statusCode).toBe(200);
    const { objectKey } = upload.body as { objectKey: string };

    // Do NOT put the object in `objects` (simulates failed PUT to S3)
    const blockedSeal = await sealCard(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: { assignmentId: 'assign-alice-bob' },
      },
      deps
    );
    expect(blockedSeal.statusCode).toBe(400);

    // Letter content is untouched
    const draftAfterFail = await getDraft({ roomId: 'room-1', userId: 'alice' }, deps);
    expect((draftAfterFail.body as { card: CardRecord }).card.letter).toBe(
      'Still my favorite winter evening.'
    );

    // Once the object is actually uploaded, sealing succeeds
    objects.set(objectKey, { contentLength: 500_000, contentType: 'image/jpeg' });
    const sealed = await sealCard(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: { assignmentId: 'assign-alice-bob' },
      },
      deps
    );
    expect(sealed.statusCode).toBe(200);
    const sealedCard = (sealed.body as { card: CardRecord }).card;
    expect(sealedCard.status).toBe('SEALED');
    expect(sealedCard.photoKey).toBe(objectKey);
    expect(sealedCard.pendingPhotoKey).toBeNull();
  });

  it('rejects draft saves, uploads, and seals against an obsolete assignmentId with 409', async () => {
    const { deps, setAssignment } = createTestDeps(ALICE_TO_BOB);

    await saveDraft(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          title: 'For Bob only',
          letter: 'Secret note for Bob.',
        },
      },
      deps
    );

    // Bob drops out -> Person 2 reassigns Alice to Carol with a NEW assignmentId
    setAssignment({
      assignmentId: 'assign-alice-carol',
      giverId: 'alice',
      recipientId: 'carol',
      recipientName: 'Carol',
      recipientWishlist: 'Books',
    });

    const staleSave = await saveDraft(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          title: 'Updated',
          letter: 'Updated',
        },
      },
      deps
    );
    expect(staleSave.statusCode).toBe(409);

    const staleUpload = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'photo',
          contentType: 'image/png',
          sizeBytes: 10_000,
        },
      },
      deps
    );
    expect(staleUpload.statusCode).toBe(409);

    const staleSeal = await sealCard(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: { assignmentId: 'assign-alice-bob' },
      },
      deps
    );
    expect(staleSeal.statusCode).toBe(409);

    // Alice's GET /me/draft now returns a fresh blank draft for Carol (Bob's note never leaks)
    const carolDraft = await getDraft({ roomId: 'room-1', userId: 'alice' }, deps);
    const carolCard = (carolDraft.body as { card: CardRecord }).card;
    expect(carolCard.assignmentId).toBe('assign-alice-carol');
    expect(carolCard.title).toBe('');
    expect(carolCard.letter).toBe('');
  });

  it('prevents editing, uploading, or re-sealing once a card is sealed', async () => {
    const { deps } = createTestDeps(ALICE_TO_BOB);

    await saveDraft(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          title: 'Final title',
          letter: 'Final heartfelt letter.',
        },
      },
      deps
    );

    const sealed = await sealCard(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: { assignmentId: 'assign-alice-bob' },
      },
      deps
    );
    expect(sealed.statusCode).toBe(200);

    const editAfterSeal = await saveDraft(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          title: 'Sneaky edit',
          letter: 'Nope.',
        },
      },
      deps
    );
    expect(editAfterSeal.statusCode).toBe(409);

    const uploadAfterSeal = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'photo',
          contentType: 'image/jpeg',
          sizeBytes: 50_000,
        },
      },
      deps
    );
    expect(uploadAfterSeal.statusCode).toBe(409);

    const doubleSeal = await sealCard(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: { assignmentId: 'assign-alice-bob' },
      },
      deps
    );
    expect(doubleSeal.statusCode).toBe(409);
  });

  it('supports optional audio upload validation (<= 2 MB) on the same route', async () => {
    const { deps } = createTestDeps(ALICE_TO_BOB);

    const tooBigAudio = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'audio',
          contentType: 'audio/webm',
          sizeBytes: 2 * 1024 * 1024 + 1,
        },
      },
      deps
    );
    expect(tooBigAudio.statusCode).toBe(400);

    const okAudio = await createUploadUrl(
      {
        roomId: 'room-1',
        userId: 'alice',
        body: {
          assignmentId: 'assign-alice-bob',
          mediaKind: 'audio',
          contentType: 'audio/webm',
          sizeBytes: 512_000,
        },
      },
      deps
    );
    expect(okAudio.statusCode).toBe(200);
    expect((okAudio.body as { objectKey: string }).objectKey).toMatch(/\.webm$/);
  });
});
