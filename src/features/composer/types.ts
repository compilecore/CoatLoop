export type CardStatus = 'DRAFT' | 'SEALED';
export type MediaKind = 'photo' | 'audio';

/**
 * Matches DynamoDB item:
 *   PK = ROOM#<roomId>
 *   SK = CARD#<assignmentId>
 */
export interface CardRecord {
  assignmentId: string;
  roomId: string;
  giverId: string;
  recipientId: string;
  title: string;
  letter: string;
  promptUsed: string | null;
  photoKey: string | null;
  photoMime: string | null;
  pendingPhotoKey: string | null;
  audioKey: string | null;
  audioMime: string | null;
  status: CardStatus;
  version: number;
  updatedAt: string;
  sealedAt: string | null;
}

export interface DraftResponse {
  card: CardRecord;
  recipientName: string;
  recipientWishlist: string | null;
  /** Preview URL supplied by the server (or local data URL in mock mode). */
  photoPreviewUrl?: string | null;
}

export interface SaveDraftRequest {
  assignmentId: string;
  title: string;
  letter: string;
  promptUsed: string | null;
  pendingPhotoKey: string | null;
  photoMime: string | null;
}

export interface UploadRequest {
  assignmentId: string;
  mediaKind: MediaKind;
  contentType: string;
  sizeBytes: number;
  /** Optional original filename (used only in mock mode to simulate failure). */
  fileName?: string;
}

export interface UploadResponse {
  uploadUrl: string;
  objectKey: string;
  expiresAt: string;
}

export interface SealRequest {
  assignmentId: string;
}

export interface SealResponse {
  card: CardRecord;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}
