
import type {
  RevealGift,
  RevealStatus,
  RevealSignature,
} from "../types";

const ROOM_ID = import.meta.env.VITE_ROOM_ID || "room-winter-2026";
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "");
const STORAGE_KEY = `coatloop:reveal:${ROOM_ID}`;

const mockGift: RevealGift = {
  assignmentId: "mock-assign-1",
  title: "The memories we made",
  letter:
    "I still remember those random evenings when we would sit together, laugh about absolutely nothing and somehow make the best memories. Merry Christmas!",
  photoUrl: null,
  audioUrl: null,
};

function readProgress(): { opened: boolean; stage: number } {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : { opened: false, stage: 0 };
  } catch {
    return { opened: false, stage: 0 };
  }
}

function saveProgress(progress: { opened: boolean; stage: number }) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
}

async function apiRequest<T>(path: string, method = "GET"): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error("AWS API URL is not configured.");
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || data.error || `API error: ${response.status}`);
  }

  return data as T;
}

export async function getRevealStatus(): Promise<RevealStatus> {
  if (!API_BASE_URL) {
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

  return apiRequest<RevealStatus>(`/rooms/${ROOM_ID}/status`);
}

export async function getMyGift(): Promise<RevealGift> {
  if (!API_BASE_URL) return mockGift;
  return apiRequest<RevealGift>(`/rooms/${ROOM_ID}/me/gift`);
}

export async function openMyGift() {
  if (API_BASE_URL) {
    const result = await apiRequest<{ success: boolean }>(
      `/rooms/${ROOM_ID}/me/open`,
      "POST"
    );
    const progress = readProgress();
    progress.opened = true;
    progress.stage = Math.max(progress.stage, 1);
    saveProgress(progress);
    return result;
  }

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

  if (API_BASE_URL) {
    return apiRequest<RevealSignature>(`/rooms/${ROOM_ID}/me/signature`);
  }

  return { senderName: "Your Secret Santa 🎅" };
}
