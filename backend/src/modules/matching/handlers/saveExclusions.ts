import type { AuthContext, MatchingService, ServiceResult } from '../services/matchingService';

export interface ApiResult<T = unknown> {
  statusCode: number;
  body: T;
}

export interface SaveExclusionsRequest {
  auth: AuthContext | null | undefined;
  roomId: string;
  body?: unknown;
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
 * PUT /rooms/{id}/me/exclusions (Deprecated)
 * Preserves authentication checks and returns 410 Gone without writing to DynamoDB.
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

    const result = await service.saveExclusions({
      auth: request.auth,
      roomId: request.roomId,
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
