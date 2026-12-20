import { getMyDrawHandler } from './handlers/getMyDraw';
import { repairAssignmentsHandler } from './handlers/repairAssignments';
import { saveExclusionsHandler, type ApiResult } from './handlers/saveExclusions';
import { startDrawHandler } from './handlers/startDraw';
import {
  MatchingRepositoryError,
  createDynamoMatchingRepositoryFromEnv,
} from './repositories/dynamoMatchingRepository';
import { MatchingService, type AuthContext } from './services/matchingService';

export interface HttpApiEvent {
  rawPath?: string;
  body?: string | null;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
  pathParameters?: Record<string, string | undefined>;
  requestContext?: {
    http?: { method?: string; path?: string };
    authorizer?: { jwt?: { claims?: Record<string, unknown> } };
  };
}

export interface HttpApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const DEFAULT_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function toResponse(result: ApiResult): HttpApiResponse {
  return {
    statusCode: result.statusCode,
    headers: DEFAULT_HEADERS,
    body: JSON.stringify(result.body),
  };
}

function errorResponse(statusCode: number, code: string, message: string): HttpApiResponse {
  return toResponse({
    statusCode,
    body: {
      success: false,
      code,
      message,
    },
  });
}

function extractVerifiedAuth(event: HttpApiEvent): AuthContext | null {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (typeof sub !== 'string' || sub.trim().length === 0) {
    return null;
  }
  return { userId: sub };
}

function parseJsonBody(event: HttpApiEvent): { ok: true; value: unknown } | { ok: false } {
  if (!event.body) {
    return { ok: true, value: {} };
  }
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    const parsed: unknown = JSON.parse(raw);
    return { ok: true, value: parsed };
  } catch {
    return { ok: false };
  }
}

/**
 * Drop-in AWS Lambda HTTP API v2 router for Person 2's 4 matching routes:
 *   PUT  /rooms/{id}/me/exclusions
 *   POST /rooms/{id}/draw
 *   GET  /rooms/{id}/me/draw
 *   POST /rooms/{id}/repair
 *
 * Returns `null` for non-matching routes so the shared Lambda can pass them on.
 * Caller identity is extracted exclusively from the verified API Gateway Cognito
 * JWT authorizer (`requestContext.authorizer.jwt.claims.sub`). No dev bypass exists.
 */
export async function handleMatchingEvent(
  event: HttpApiEvent,
  service?: MatchingService
): Promise<HttpApiResponse | null> {
  const method = (event.requestContext?.http?.method ?? '').toUpperCase();
  const path = event.rawPath ?? event.requestContext?.http?.path ?? '';

  const match = path.match(/^\/rooms\/([^/]+)\/(me\/exclusions|me\/draw|draw|repair)$/);
  if (!match) {
    return null;
  }

  const routeKey = match[2];
  const isKnownMethod =
    (routeKey === 'me/exclusions' && method === 'PUT') ||
    (routeKey === 'draw' && method === 'POST') ||
    (routeKey === 'me/draw' && method === 'GET') ||
    (routeKey === 'repair' && method === 'POST');

  if (!isKnownMethod) {
    return null;
  }

  let roomId: string;
  try {
    roomId = decodeURIComponent(match[1]);
  } catch {
    return errorResponse(400, 'INVALID_ROOM_ID', 'Invalid room identifier.');
  }

  const auth = extractVerifiedAuth(event);
  if (!auth) {
    return errorResponse(401, 'UNAUTHENTICATED', 'Authentication is required.');
  }

  let resolvedService = service;
  if (!resolvedService) {
    try {
      resolvedService = new MatchingService({
        repo: createDynamoMatchingRepositoryFromEnv(),
      });
    } catch (err) {
      if (err instanceof MatchingRepositoryError && err.kind === 'CONFIGURATION') {
        return errorResponse(500, 'CONFIGURATION_ERROR', 'Server configuration error.');
      }
      return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
    }
  }

  if (routeKey === 'me/exclusions') {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return errorResponse(400, 'INVALID_JSON', 'Invalid JSON body.');
    }
    return toResponse(
      await saveExclusionsHandler({ auth, roomId, body: parsed.value }, resolvedService)
    );
  }

  if (routeKey === 'draw') {
    return toResponse(await startDrawHandler({ auth, roomId }, resolvedService));
  }

  if (routeKey === 'me/draw') {
    return toResponse(await getMyDrawHandler({ auth, roomId }, resolvedService));
  }

  if (routeKey === 'repair') {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return errorResponse(400, 'INVALID_JSON', 'Invalid JSON body.');
    }
    return toResponse(
      await repairAssignmentsHandler({ auth, roomId, body: parsed.value }, resolvedService)
    );
  }

  return null;
}
