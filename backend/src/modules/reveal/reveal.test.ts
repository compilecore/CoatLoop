
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getGift, openGift, getSignature } from "./handlers";
import type { RevealDeps, RevealCard } from "./types";

describe("Reveal handlers", () => {
  let deps: RevealDeps;

  const card: RevealCard = {
    assignmentId: "assignment-1",
    roomId: "room-1",
    giverId: "giver-1",
    recipientId: "recipient-1",
    title: "A little surprise",
    letter: "Happy holidays!",
    photoKey: null,
    photoMime: null,
    audioKey: null,
    audioMime: null,
    status: "SEALED",
    sealedAt: "2026-12-20T00:00:00.000Z"
  };

  beforeEach(() => {
    deps = {
      repo: {
        getRecipientAssignment: vi.fn().mockResolvedValue({
          assignmentId: "assignment-1",
          giverId: "giver-1",
          recipientId: "recipient-1"
        }),
        getCard: vi.fn().mockResolvedValue(card),
        getOpening: vi.fn().mockResolvedValue(null),
        putOpeningIfAbsent: vi.fn().mockResolvedValue(true),
        getRoomPhase: vi.fn().mockResolvedValue("REVEALED"),
        getSenderProfile: vi.fn().mockResolvedValue({
          userId: "giver-1",
          displayName: "Alex"
        })
      },
      storage: {
        createPresignedGetUrl: vi.fn()
      },
      now: () => new Date("2026-12-20T00:00:00.000Z")
    };
  });

  it("returns gift without revealing sender identity", async () => {
    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(result.body).not.toHaveProperty("giverId");
    expect(result.body).not.toHaveProperty("senderName");
  });

  it("blocks gift access before reveal", async () => {
    vi.mocked(deps.repo.getRoomPhase).mockResolvedValue("DRAWN");

    const result = await getGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(409);
  });

  it("records gift opening", async () => {
    const result = await openGift(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(deps.repo.putOpeningIfAbsent).toHaveBeenCalledOnce();
  });

  it("does not reveal sender before opening", async () => {
    const result = await getSignature(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(403);
  });

  it("reveals sender after opening", async () => {
    vi.mocked(deps.repo.getOpening).mockResolvedValue({
      recipientId: "recipient-1",
      assignmentId: "assignment-1",
      openedAt: "2026-12-20T00:00:00.000Z"
    });

    const result = await getSignature(deps, "room-1", "recipient-1");

    expect(result.statusCode).toBe(200);
    expect(result.body).toHaveProperty("senderName", "Alex");
  });
});