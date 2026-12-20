export type RevealStage = "ENVELOPE" | "LETTER" | "SIGNATURE";

export type GiftStatus = "READY" | "NOT_READY";

export interface RevealGift {
  assignmentId: string;
  title: string;
  letter: string;
  photoUrl: string | null;
  audioUrl: string | null;
}

export interface RevealStatus {
  roomId: string;
  phase: "LOBBY" | "DRAWN" | "REVEALED";
  serverTime: string;
  revealAt: string;
  openedCount: number;
  totalGifts: number;
  giftStatus: GiftStatus;
}

export interface RevealSignature {
  senderName: string;
}