import { createUploadUrl, getDraft, saveDraft, sealCard } from './handlers';
import { createDynamoComposerRepository, createS3MediaStorage } from './awsAdapters';
import type { ApiResult, ComposerDeps } from './types';

export interface HttpApiEvent {
  rawPath?: string;
  body?: string | null;
  headers?: Record<string, string | undefined>;
  pathParameters?: Record<string, string | undefined>;
  requestContext?: {
    http?: { method?: string; path?: string };
    authorizer?: { jwt?: { claims?: Record<string, unknown> } };
  };
}

export interface HandleComposerOptions {
  /**
   * Temporary testing escape hatch ONLY when no Cognito authorizer is attached yet.
   * Must remain false/unset in production.
   */
  allowDevUserHeader?: boolean;
}

export interface HttpApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const DEFAULT_HEADERS = {
  'Content-Type': 'application/json',
};

function toResponse(result: ApiResult): HttpApiResponse {
  return {
    statusCode: result.statusCode,
    headers: DEFAULT_HEADERS,
    body: JSON.stringify(result.body),
  };
}

/**
 * Drop-in Lambda router for all 4 Task 3 routes:
 *   GET  /rooms/{id}/me/draft
 *   PUT  /rooms/{id}/me/draft
 *   POST /rooms/{id}/me/upload
 *   POST /rooms/{id}/me/seal
 *
 * Returns null if the request does not match a composer route so the shared Lambda can pass it on.
 */
export async function handleComposerEvent(
  event: HttpApiEvent,
  deps?: ComposerDeps,
  options?: HandleComposerOptions
): Promise<HttpApiResponse | null> {
  const method = (event.requestContext?.http?.method ?? '').toUpperCase();
  const path = event.rawPath ?? event.requestContext?.http?.path ?? '';
  const match = path.match(/^\/rooms\/([^/]+)\/me\/(draft|upload|seal)$/);
  if (!match) return null;

  const roomId = decodeURIComponent(match[1]);
  const action = match[2];

  // Always derive caller identity from the verified Cognito JWT token in production.
  let sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if ((typeof sub !== 'string' || !sub) && options?.allowDevUserHeader) {
    const devHeader =
      event.headers?.['x-dev-user-id'] ?? event.headers?.['X-Dev-User-Id'];
    if (typeof devHeader === 'string' && devHeader.trim()) {
      sub = devHeader.trim();
    }
  }
  if (typeof sub !== 'string' || !sub) {
    return toResponse({ statusCode: 401, body: { message: 'Unauthorized.' } });
  }

  let parsedBody: Record<string, unknown> = {};
  if (event.body) {
    try {
      parsedBody = JSON.parse(event.body) as Record<string, unknown>;
    } catch {
      return toResponse({ statusCode: 400, body: { message: 'Invalid JSON body.' } });
    }
  }

  const resolvedDeps: ComposerDeps = deps ?? {
    repo: createDynamoComposerRepository({
      tableName: process.env.TABLE_NAME ?? 'MemoryExchangeTable',
      region: process.env.AWS_REGION ?? 'ap-south-1',
    }),
    storage: createS3MediaStorage({
      bucketName: process.env.MEDIA_BUCKET_NAME ?? 'memory-exchange-media-2026-p3',
      region: process.env.AWS_REGION ?? 'ap-south-1',
    }),
  };

  if (action === 'draft' && method === 'GET') {
    return toResponse(await getDraft({ roomId, userId: sub }, resolvedDeps));
  }
  if (action === 'draft' && method === 'PUT') {
    return toResponse(await saveDraft({ roomId, userId: sub, body: parsedBody }, resolvedDeps));
  }
  if (action === 'upload' && method === 'POST') {
    return toResponse(await createUploadUrl({ roomId, userId: sub, body: parsedBody }, resolvedDeps));
  }
  if (action === 'seal' && method === 'POST') {
    return toResponse(await sealCard({ roomId, userId: sub, body: parsedBody }, resolvedDeps));
  }

  return null;
}
