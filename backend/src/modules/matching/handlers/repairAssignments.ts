import type { AuthContext, MatchingService } from '../services/matchingService';
import type { ApiResult } from './saveExclusions';

export interface RepairAssignmentsRequest {
  auth: AuthContext | null | undefined;
  roomId: string;
  body: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * POST /rooms/{id}/repair
 * Intentionally ignores any client-supplied override flags (force, ignoreSealedCards,
 * consentGranted, isHost, etc.) and returns aggregate summary counts only.
 */
export async function repairAssignmentsHandler(
  request: RepairAssignmentsRequest,
  service: MatchingService
): Promise<ApiResult> {
  try {
    if (!request.auth) {
      return {
        statusCode: 401,
        body: { success: false, code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
      };
    }

    if (!isPlainObject(request.body) || typeof request.body.droppedUserId !== 'string') {
      return {
        statusCode: 400,
        body: {
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must include a droppedUserId string.',
        },
      };
    }

    let expectedVersion: number | undefined;
    if (request.body.expectedVersion !== undefined) {
      if (
        typeof request.body.expectedVersion !== 'number' ||
        !Number.isInteger(request.body.expectedVersion) ||
        request.body.expectedVersion < 0
      ) {
        return {
          statusCode: 400,
          body: {
            success: false,
            code: 'INVALID_REQUEST_BODY',
            message: 'expectedVersion must be a non-negative integer when provided.',
          },
        };
      }
      expectedVersion = request.body.expectedVersion;
    }

    const result = await service.repairAssignments({
      auth: request.auth,
      roomId: request.roomId,
      droppedUserId: request.body.droppedUserId,
      expectedVersion,
    });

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
