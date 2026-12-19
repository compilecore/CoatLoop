export const WRITING_PROMPTS = [
  'What tiny moment with them do you still remember?',
  'Something you did for me that you probably don’t remember.',
  'A moment I wish we could relive.',
  'Something I’ve always wanted to thank you for.',
  'Something I hope we do next year.',
] as const;

export const TITLE_MAX_LENGTH = 60;
export const LETTER_MAX_LENGTH = 2000;

export const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_AUDIO_TYPES = ['audio/webm', 'audio/mp4', 'audio/mpeg'] as const;
export const AUDIO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export function validatePhotoFile(file: { type: string; size: number }): string | null {
  if (!(ALLOWED_PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return 'Please choose a JPEG, PNG, or WebP image.';
  }
  if (file.size <= 0) {
    return 'This file appears to be empty.';
  }
  if (file.size > PHOTO_MAX_BYTES) {
    return 'Photo must be 5 MB or smaller.';
  }
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
