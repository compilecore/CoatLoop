
import type { RevealDeps, ApiResult, OpeningRecord } from "./types";

const getNow = (deps: RevealDeps): string =>
  (deps.now ?? (() => new Date()))().toISOString();

const error = (statusCode: number, message: string): ApiResult => ({
  statusCode,
  body: { message }
});

// GET /rooms/{id}/me/gift
export async function getGift(
  deps: RevealDeps,
  roomId: string,
  recipientId: string
): Promise<ApiResult> {
  const phase = await deps.repo.getRoomPhase(roomId);

  if (phase !== "REVEALED") {
    return error(409, "The gift is not available yet.");
  }

  const assignment = await deps.repo.getRecipientAssignment(roomId, recipientId);

  if (!assignment) {
    return error(404, "No gift assignment found.");
  }

  const card = await deps.repo.getCard(roomId, assignment.assignmentId);

  if (
    !card ||
    card.status !== "SEALED" ||
    card.recipientId !== recipientId ||
    card.assignmentId !== assignment.assignmentId
  ) {
    return error(404, "No sealed gift is available.");
  }

  const photoUrl = card.photoKey
    ? await deps.storage.createPresignedGetUrl(card.photoKey, 300)
    : null;

  const audioUrl = card.audioKey
    ? await deps.storage.createPresignedGetUrl(card.audioKey, 300)
    : null;

  return {
    statusCode: 200,
    body: {
      assignmentId: card.assignmentId,
      title: card.title,
      letter: card.letter,
      photoUrl,
      audioUrl,
      sealedAt: card.sealedAt
    }
  };
}

// POST /rooms/{id}/me/open
export async function openGift(
  deps: RevealDeps,
  roomId: string,
  recipientId: string
): Promise<ApiResult> {
  const phase = await deps.repo.getRoomPhase(roomId);

  if (phase !== "REVEALED") {
    return error(409, "The reveal has not started yet.");
  }

  const assignment = await deps.repo.getRecipientAssignment(roomId, recipientId);

  if (!assignment) {
    return error(404, "No gift assignment found.");
  }

  const card = await deps.repo.getCard(roomId, assignment.assignmentId);

  if (!card || card.status !== "SEALED" || card.recipientId !== recipientId) {
    return error(409, "The sealed gift is not available.");
  }

  const existing = await deps.repo.getOpening(roomId, recipientId);

  if (existing) {
    if (existing.assignmentId !== assignment.assignmentId) {
      return error(409, "The gift assignment has changed.");
    }

    return {
      statusCode: 200,
      body: {
        message: "Gift already opened.",
        openedAt: existing.openedAt
      }
    };
  }

  const record: OpeningRecord = {
    recipientId,
    assignmentId: assignment.assignmentId,
    openedAt: getNow(deps)
  };

  const saved = await deps.repo.putOpeningIfAbsent(roomId, record);

  if (!saved) {
    return error(409, "The gift opening could not be recorded.");
  }

  return {
    statusCode: 200,
    body: {
      message: "Gift opened successfully.",
      openedAt: record.openedAt
    }
  };
}

// GET /rooms/{id}/me/signature
export async function getSignature(
  deps: RevealDeps,
  roomId: string,
  recipientId: string
): Promise<ApiResult> {
  const opening = await deps.repo.getOpening(roomId, recipientId);

  if (!opening) {
    return error(403, "Open your gift before revealing the sender.");
  }

  const assignment = await deps.repo.getRecipientAssignment(roomId, recipientId);

  if (!assignment || assignment.assignmentId !== opening.assignmentId) {
    return error(409, "The gift assignment has changed.");
  }

  const sender = await deps.repo.getSenderProfile(
  roomId,
  assignment.giverId
  );

  if (!sender) {
    return error(404, "Sender profile not found.");
  }

  return {
    statusCode: 200,
    body: {
      senderName: sender.displayName,
      openedAt: opening.openedAt
    }
  };
}