import type {
  RevealGift,
  RevealStatus,
  RevealSignature,
} from "../types";

const ROOM_ID = "room-winter-2026";
const STORAGE_KEY = `coatloop:reveal:${ROOM_ID}`;

const mockGift: RevealGift = {
  assignmentId: "mock-assign-1",
  title: "The memories we made",
  letter:
    "I still remember those random evenings when we would sit together, laugh about absolutely nothing and somehow make the best memories. I hope we never lose that. Thank you for being one of my favourite parts of this journey. Merry Christmas! ❤️",
  photoUrl: null,
  audioUrl: null,
};

function readProgress() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved
      ? JSON.parse(saved)
      : { opened: false, stage: 0 };
  } catch {
    return { opened: false, stage: 0 };
  }
}

function saveProgress(progress: { opened: boolean; stage: number }) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
}

export async function getRevealStatus(): Promise<RevealStatus> {
  return {
    roomId: ROOM_ID,
    phase: "REVEALED",
    serverTime: new Date().toISOString(),
    revealAt: new Date(Date.now() - 60_000).toISOString(),
    openedCount: 2,
    totalGifts: 4,
    giftStatus: "READY",
  };
}

export async function getMyGift(): Promise<RevealGift> {
  return mockGift;
}

export async function openMyGift() {
  const progress = readProgress();
  progress.opened = true;
  progress.stage = Math.max(progress.stage, 1);
  saveProgress(progress);
  return { success: true };
}

export async function advanceRevealStage(stage: number) {
  const progress = readProgress();
  progress.stage = Math.max(progress.stage, stage);
  saveProgress(progress);
}

export async function getRevealProgress() {
  return readProgress();
}

export async function getMySignature(): Promise<RevealSignature> {
  const progress = readProgress();

  if (!progress.opened || progress.stage < 2) {
    throw new Error("The signature is still locked.");
  }

  // Demo-only mock identity. Production must obtain this from
  // an independently authorized backend endpoint.
  return { senderName: "Your Secret Santa 🎅" };
}