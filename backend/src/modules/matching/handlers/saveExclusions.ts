import type { AuthContext, MatchingService, ServiceResult } from '../services/matchingService';

export interface ApiResult<T = unknown> {
  statusCode: number;
  body: T;
}

export interface SaveExclusionsRequest {
  auth: AuthContext | null | undefined;
  roomId: string;
  body: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mapResult<T>(result: ServiceResult<T>): ApiResult {
  if (result.ok) {
    return { statusCode: 200, body: result.data };
  }
  const errorBody: Record<string, unknown> = {
    success: false,
    code: result.code,
    message: result.message,
  };
  if (result.requiresConsent !== undefined) {
    errorBody.requiresConsent = result.requiresConsent;
  }
  return { statusCode: result.statusCode, body: errorBody };
}

/**
 * PUT /rooms/{id}/me/exclusions
 * Acting user always comes from trusted `request.auth`, never the request body.
 */
export async function saveExclusionsHandler(
  request: SaveExclusionsRequest,
  service: MatchingService
): Promise<ApiResult> {
  try {
    if (!request.auth) {
      return {
        statusCode: 401,
        body: { success: false, code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
      };
    }

    if (!isPlainObject(request.body) || !Array.isArray(request.body.excludedUserIds)) {
      return {
        statusCode: 400,
        body: {
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must include an excludedUserIds string array.',
        },
      };
    }

    const rawIds = request.body.excludedUserIds;
    const excludedUserIds: string[] = [];
    for (const item of rawIds) {
      if (typeof item !== 'string') {
        return {
          statusCode: 400,
          body: {
            success: false,
            code: 'INVALID_REQUEST_BODY',
            message: 'Every entry in excludedUserIds must be a string.',
          },
        };
      }
      excludedUserIds.push(item);
    }

    const result = await service.saveExclusions({
      auth: request.auth,
      roomId: request.roomId,
      excludedUserIds,
    });

    return mapResult(result);
  } catch {
    return {
      statusCode: 500,
      body: {
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      },
    };
  }
}
