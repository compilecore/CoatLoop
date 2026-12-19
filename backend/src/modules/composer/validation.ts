import type { MediaKind, ObjectMetadata } from './types';

export const TITLE_MAX_LENGTH = 60;
export const LETTER_MAX_LENGTH = 2000;

export const PHOTO_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const AUDIO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const ALLOWED_AUDIO_TYPES = new Set(['audio/webm', 'audio/mp4', 'audio/mpeg']);

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
};

export function validateDraftText(title: unknown, letter: unknown): string | null {
  if (typeof title !== 'string' || typeof letter !== 'string') {
    return 'Title and letter must be text.';
  }
  if (title.length > TITLE_MAX_LENGTH) {
    return `Title must be ${TITLE_MAX_LENGTH} characters or fewer.`;
  }
  if (letter.length > LETTER_MAX_LENGTH) {
    return `Letter must be ${LETTER_MAX_LENGTH} characters or fewer.`;
  }
  return null;
}

export function validateUploadParams(
  mediaKind: unknown,
  contentType: unknown,
  sizeBytes: unknown
): string | null {
  if (mediaKind !== 'photo' && mediaKind !== 'audio') {
    return 'mediaKind must be "photo" or "audio".';
  }
  if (typeof contentType !== 'string') {
    return 'contentType is required.';
  }
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return 'sizeBytes must be a positive number.';
  }

  if (mediaKind === 'photo') {
    if (!ALLOWED_PHOTO_TYPES.has(contentType)) {
      return 'Photo must be JPEG, PNG, or WebP.';
    }
    if (sizeBytes > PHOTO_MAX_BYTES) {
      return 'Photo must be 5 MB or smaller.';
    }
  } else {
    if (!ALLOWED_AUDIO_TYPES.has(contentType)) {
      return 'Audio must be WebM, MP4/M4A, or MP3.';
    }
    if (sizeBytes > AUDIO_MAX_BYTES) {
      return 'Audio must be 2 MB or smaller.';
    }
  }
  return null;
}

export function validateUploadedObject(
  meta: ObjectMetadata,
  mediaKind: MediaKind
): string | null {
  const allowed = mediaKind === 'photo' ? ALLOWED_PHOTO_TYPES : ALLOWED_AUDIO_TYPES;
  const maxBytes = mediaKind === 'photo' ? PHOTO_MAX_BYTES : AUDIO_MAX_BYTES;

  if (!allowed.has(meta.contentType)) {
    return `Uploaded ${mediaKind} has an unsupported content type.`;
  }
  if (meta.contentLength <= 0 || meta.contentLength > maxBytes) {
    return `Uploaded ${mediaKind} exceeds the maximum allowed size.`;
  }
  return null;
}

/**
 * Generates an immutable random S3 key scoped to the room and assignment ID.
 * Reassigned givers get a new assignmentId so old cards can never be overwritten or leaked.
 */
export function buildObjectKey(
  roomId: string,
  assignmentId: string,
  contentType: string,
  id: string
): string {
  const ext = EXT_BY_MIME[contentType] ?? 'bin';
  return `rooms/${roomId}/${assignmentId}/${id}.${ext}`;
}
