
import {
  getGift,
  openGift,
  getSignature,
} from './handlers';

import {
  createDynamoRevealRepository,
  createRevealStorage,
} from './awsAdapters';

import type {
  RevealDeps,
  ApiResult,
} from './types';

import type {
  HttpApiEvent,
  HttpApiResponse,
} from '../composer/lambdaRouter';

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
 * Handles:
 * GET  /rooms/{id}/me/gift
 * POST /rooms/{id}/me/open
 * GET  /rooms/{id}/me/signature
 *
 * Returns null when the request is not a Reveal route.
 */
export async function handleRevealEvent(
  event: HttpApiEvent,
  deps?: RevealDeps
): Promise<HttpApiResponse | null> {
  const method = (
    event.requestContext?.http?.method ?? ''
  ).toUpperCase();

  const path =
    event.rawPath ??
    event.requestContext?.http?.path ??
    '';

  const match = path.match(
    /^\/rooms\/([^/]+)\/me\/(gift|open|signature)$/
  );

  if (!match) return null;

  const roomId = decodeURIComponent(match[1]);
  const action = match[2];

  // Reveal requires a verified Cognito JWT identity.
  // Do not accept user IDs supplied through browser headers.
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;

  if (typeof sub !== 'string' || !sub.trim()) {
    return toResponse({
      statusCode: 401,
      body: { message: 'Unauthorized.' },
    });
  }

  const resolvedDeps: RevealDeps = deps ?? {
    repo: createDynamoRevealRepository({
      tableName: process.env.TABLE_NAME ?? 'MemoryExchangeTable',
      region: process.env.AWS_REGION ?? 'ap-south-1',
    }),
    storage: createRevealStorage({
      bucketName:
        process.env.MEDIA_BUCKET_NAME ??
        'memory-exchange-media-2026-p3',
      region: process.env.AWS_REGION ?? 'ap-south-1',
    }),
  };

  if (action === 'gift' && method === 'GET') {
    return toResponse(
      await getGift(resolvedDeps, roomId, sub)
    );
  }

  if (action === 'open' && method === 'POST') {
    return toResponse(
      await openGift(resolvedDeps, roomId, sub)
    );
  }

  if (action === 'signature' && method === 'GET') {
    return toResponse(
      await getSignature(resolvedDeps, roomId, sub)
    );
  }

  return null;
}
