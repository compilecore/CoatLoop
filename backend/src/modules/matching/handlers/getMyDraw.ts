import type { AuthContext, MatchingService } from '../services/matchingService';
import type { ApiResult } from './saveExclusions';

export interface GetMyDrawRequest {
  auth: AuthContext | null | undefined;
  roomId: string;
}

/**
 * GET /rooms/{id}/me/draw
 * Never accepts a giverId from query parameters or body; always resolves from `request.auth`.
 */
export async function getMyDrawHandler(
  request: GetMyDrawRequest,
  service: MatchingService
): Promise<ApiResult> {
  try {
    const result = await service.getMyDraw({
      auth: request.auth,
      roomId: request.roomId,
    });

    if (result.ok) {
      return { statusCode: 200, body: result.data };
    }

    return {
      statusCode: result.statusCode,
      body: {
        success: false,
        code: result.code,
        message: result.message,
      },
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
