import {
  ApiError,
  type CardRecord,
  type DraftResponse,
  type SaveDraftRequest,
  type SealRequest,
  type SealResponse,
  type UploadRequest,
  type UploadResponse,
} from './types';
import { ALLOWED_PHOTO_TYPES, PHOTO_MAX_BYTES, LETTER_MAX_LENGTH, TITLE_MAX_LENGTH } from './prompts';

/**
 * Defaults to local mock mode so `npm run dev` works without AWS.
 * To connect to your live API Gateway, create a `.env.local` file with:
 *   VITE_USE_MOCK=false
 *   VITE_API_BASE_URL=https://xxxx.execute-api.ap-south-1.amazonaws.com
 *   VITE_DEV_USER_ID=alice   # temporary only before Person 1's Cognito login is wired
 */
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

const API_BASE_URL = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '').replace(
  /\/+$/,
  ''
);
const DEV_USER_ID = (import.meta.env.VITE_DEV_USER_ID as string | undefined) ?? '';

/** Hook for Person 1's Cognito JWT token when USE_MOCK is false. */
let authTokenProvider: () => Promise<string | null> = async () => null;
export const getSessionToken = () => authTokenProvider();
export function setAuthTokenProvider(provider: () => Promise<string | null>) {
  authTokenProvider = provider;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await authTokenProvider();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (DEV_USER_ID) {
    headers['x-dev-user-id'] = DEV_USER_ID;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
    throw new ApiError(res.status, body?.message ?? `Request failed (${res.status})`, body?.code);
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Mock store (localStorage-backed so refreshing restores your saved draft)
// ---------------------------------------------------------------------------

interface MockStoreEntry {
  card: CardRecord;
  recipientName: string;
  recipientWishlist: string | null;
  photoPreviewUrl: string | null;
  /** Tracks whether the pending mock upload actually completed. */
  uploadedKeys: string[];
}

const MOCK_ACTIVE_ASSIGNMENT = 'mock-assign-1';
const MOCK_GIVER_ID = 'mock-user-me';
const MOCK_RECIPIENT_ID = 'mock-user-alex';
const MOCK_RECIPIENT_NAME = 'Alex';
const MOCK_RECIPIENT_WISHLIST =
  'Loves handwritten notes, filter coffee, and grainy photos from our hostel terrace.';

function mockStorageKey(roomId: string): string {
  return `memory-exchange:mock-draft:${roomId}`;
}

function createBlankCard(roomId: string): CardRecord {
  return {
    assignmentId: MOCK_ACTIVE_ASSIGNMENT,
    roomId,
    giverId: MOCK_GIVER_ID,
    recipientId: MOCK_RECIPIENT_ID,
    title: '',
    letter: '',
    promptUsed: null,
    photoKey: null,
    photoMime: null,
    pendingPhotoKey: null,
    audioKey: null,
    audioMime: null,
    status: 'DRAFT',
    version: 0,
    updatedAt: new Date().toISOString(),
    sealedAt: null,
  };
}

function readMockEntry(roomId: string): MockStoreEntry {
  try {
    const raw = localStorage.getItem(mockStorageKey(roomId));
    if (raw) {
      return JSON.parse(raw) as MockStoreEntry;
    }
  } catch {
    // Fall back to blank draft if storage is unreadable
  }
  return {
    card: createBlankCard(roomId),
    recipientName: MOCK_RECIPIENT_NAME,
    recipientWishlist: MOCK_RECIPIENT_WISHLIST,
    photoPreviewUrl: null,
    uploadedKeys: [],
  };
}

function writeMockEntry(roomId: string, entry: MockStoreEntry): void {
  try {
    localStorage.setItem(mockStorageKey(roomId), JSON.stringify(entry));
  } catch {
    // If a large image data URL hits localStorage quota, still persist the text draft.
    const trimmed: MockStoreEntry = { ...entry, photoPreviewUrl: null };
    localStorage.setItem(mockStorageKey(roomId), JSON.stringify(trimmed));
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read file for preview.'));
    reader.readAsDataURL(file);
  });
}

// Keep track of pending mock objectKey -> failure flag for simulated failure testing
const mockPendingFailures = new Map<string, boolean>();

// ---------------------------------------------------------------------------
// Public API used by ComposerPage
// ---------------------------------------------------------------------------

export async function getDraft(roomId: string): Promise<DraftResponse> {
  if (!USE_MOCK) {
    return apiFetch<DraftResponse>(`/rooms/${encodeURIComponent(roomId)}/me/draft`);
  }
  await delay(150);
  const entry = readMockEntry(roomId);
  return {
    card: entry.card,
    recipientName: entry.recipientName,
    recipientWishlist: entry.recipientWishlist,
    photoPreviewUrl: entry.photoPreviewUrl,
  };
}

export async function saveDraft(roomId: string, body: SaveDraftRequest): Promise<CardRecord> {
  if (!USE_MOCK) {
    return apiFetch<CardRecord>(`/rooms/${encodeURIComponent(roomId)}/me/draft`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  await delay(200);
  const entry = readMockEntry(roomId);
  if (body.assignmentId !== entry.card.assignmentId) {
    throw new ApiError(
      409,
      'Your recipient assignment has changed. Refresh to continue.',
      'STALE_ASSIGNMENT'
    );
  }
  if (entry.card.status === 'SEALED') {
    throw new ApiError(409, 'This card is already sealed and cannot be edited.', 'ALREADY_SEALED');
  }
  if (body.title.length > TITLE_MAX_LENGTH) {
    throw new ApiError(400, `Title must be ${TITLE_MAX_LENGTH} characters or fewer.`);
  }
  if (body.letter.length > LETTER_MAX_LENGTH) {
    throw new ApiError(400, `Letter must be ${LETTER_MAX_LENGTH} characters or fewer.`);
  }

  const nextCard: CardRecord = {
    ...entry.card,
    title: body.title,
    letter: body.letter,
    promptUsed: body.promptUsed,
    pendingPhotoKey: body.pendingPhotoKey,
    photoMime: body.pendingPhotoKey ? body.photoMime : null,
    version: entry.card.version + 1,
    updatedAt: new Date().toISOString(),
  };

  writeMockEntry(roomId, {
    ...entry,
    card: nextCard,
    photoPreviewUrl: body.pendingPhotoKey ? entry.photoPreviewUrl : null,
  });
  return nextCard;
}

export async function requestUploadUrl(
  roomId: string,
  body: UploadRequest
): Promise<UploadResponse> {
  if (!USE_MOCK) {
    return apiFetch<UploadResponse>(`/rooms/${encodeURIComponent(roomId)}/me/upload`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  await delay(150);
  const entry = readMockEntry(roomId);
  if (body.assignmentId !== entry.card.assignmentId) {
    throw new ApiError(
      409,
      'Your recipient assignment has changed. Refresh to continue.',
      'STALE_ASSIGNMENT'
    );
  }
  if (entry.card.status === 'SEALED') {
    throw new ApiError(409, 'Sealed cards cannot be modified.', 'ALREADY_SEALED');
  }
  if (body.mediaKind === 'photo') {
    if (!(ALLOWED_PHOTO_TYPES as readonly string[]).includes(body.contentType)) {
      throw new ApiError(400, 'Only JPEG, PNG, and WebP photos are allowed.');
    }
    if (body.sizeBytes <= 0 || body.sizeBytes > PHOTO_MAX_BYTES) {
      throw new ApiError(400, 'Photo must be 5 MB or smaller.');
    }
  }

  const ext = body.contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'bin';
  const objectKey = `rooms/${roomId}/${body.assignmentId}/${crypto.randomUUID()}.${ext}`;
  const shouldFail = Boolean(body.fileName && /fail/i.test(body.fileName));
  mockPendingFailures.set(objectKey, shouldFail);

  writeMockEntry(roomId, {
    ...entry,
    card: {
      ...entry.card,
      pendingPhotoKey: objectKey,
      photoMime: body.contentType,
      updatedAt: new Date().toISOString(),
    },
  });

  return {
    uploadUrl: `mock://s3/${objectKey}`,
    objectKey,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  };
}

/**
 * Uploads directly to S3 via PUT using XMLHttpRequest so we get real upload progress %.
 * In mock mode, animates 0% -> 100% and persists the preview in localStorage.
 */
export async function uploadFileToPresignedUrl(
  roomId: string,
  uploadUrl: string,
  objectKey: string,
  file: File,
  onProgress: (percent: number) => void
): Promise<void> {
  if (!USE_MOCK) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          resolve();
        } else {
          reject(new Error(`Upload failed (HTTP ${xhr.status}). Please try again.`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading photo. Please retry.'));
      xhr.send(file);
    });
  }

  const shouldFail = mockPendingFailures.get(objectKey) ?? false;
  for (const step of [20, 45, 70]) {
    await delay(140);
    onProgress(step);
  }
  if (shouldFail) {
    // Allow retry to succeed on the next attempt? Keep failing only for this filename.
    throw new Error('Simulated upload error. Remove the file or try another photo.');
  }

  const dataUrl = file.size <= 1.5 * 1024 * 1024 ? await fileToDataUrl(file) : null;
  const entry = readMockEntry(roomId);
  const uploadedKeys = Array.from(new Set([...entry.uploadedKeys, objectKey]));
  writeMockEntry(roomId, {
    ...entry,
    uploadedKeys,
    photoPreviewUrl: dataUrl,
  });

  await delay(140);
  onProgress(100);
}

export async function sealCard(roomId: string, body: SealRequest): Promise<SealResponse> {
  if (!USE_MOCK) {
    return apiFetch<SealResponse>(`/rooms/${encodeURIComponent(roomId)}/me/seal`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  await delay(250);
  const entry = readMockEntry(roomId);
  if (body.assignmentId !== entry.card.assignmentId) {
    throw new ApiError(
      409,
      'Your recipient assignment has changed. Refresh to write for your new match.',
      'STALE_ASSIGNMENT'
    );
  }
  if (entry.card.status === 'SEALED') {
    throw new ApiError(409, 'This card is already sealed.', 'ALREADY_SEALED');
  }
  if (!entry.card.title.trim() || !entry.card.letter.trim()) {
    throw new ApiError(400, 'Please add both a title and a letter before sealing.');
  }
  if (entry.card.pendingPhotoKey && !entry.uploadedKeys.includes(entry.card.pendingPhotoKey)) {
    throw new ApiError(
      400,
      'Your photo has not finished uploading yet. Wait for it to finish or remove it before sealing.'
    );
  }

  const sealedCard: CardRecord = {
    ...entry.card,
    photoKey: entry.card.pendingPhotoKey ?? entry.card.photoKey,
    pendingPhotoKey: null,
    status: 'SEALED',
    version: entry.card.version + 1,
    updatedAt: new Date().toISOString(),
    sealedAt: new Date().toISOString(),
  };
  writeMockEntry(roomId, { ...entry, card: sealedCard });
  return { card: sealedCard };
}
