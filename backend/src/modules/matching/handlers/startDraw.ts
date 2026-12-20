import type { AuthContext, MatchingService } from '../services/matchingService';
import type { ApiResult } from './saveExclusions';

export interface StartDrawRequest {
  auth: AuthContext | null | undefined;
  roomId: string;
}

/**
 * POST /rooms/{id}/draw
 * Host role is determined exclusively from authoritative room metadata.
 */
export async function startDrawHandler(
  request: StartDrawRequest,
  service: MatchingService
): Promise<ApiResult> {
  try {
    const result = await service.startDraw({
      auth: request.auth,
      roomId: request.roomId,
    });

    if (result.ok) {
      return { statusCode: 200, body: result.data };
    }

    const errorBody: Record<string, unknown> = {
      success: false,
      code: result.code,
      message: result.message,
    };
    if (result.readyCount !== undefined) {
      errorBody.readyCount = result.readyCount;
      errorBody.totalCount = result.totalCount;
      errorBody.pendingCount = result.pendingCount;
    }

    return {
      statusCode: result.statusCode,
      body: errorBody,
    };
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
