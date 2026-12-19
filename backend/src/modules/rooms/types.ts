export type RoomPhase = 'LOBBY' | 'DRAWN' | 'REVEALED';
export interface Room {
  PK: string; SK: 'META'; roomId: string; roomName: string; hostId: string;
  phase: RoomPhase; budget: number; revealAt: string; inviteCode: string;
  inviteExpiresAt: string; memberCount: number; version: number; createdAt: string;
}
export interface Member {
  PK: string; SK: string; userId: string; displayName: string;
  wishlist: string[]; status: 'ACTIVE' | 'DROPPED';
}
export interface Invite { PK: string; SK: 'LOOKUP'; roomId: string; expiresAt: string }
export interface RoomsRepository {
  createRoom(room: Room, host: Member, invite: Invite): Promise<boolean>;
  getInvite(code: string): Promise<Invite | null>;
  getRoom(roomId: string): Promise<Room | null>;
  getMember(roomId: string, userId: string): Promise<Member | null>;
  listMembers(roomId: string): Promise<Member[]>;
  getProgress(roomId: string): Promise<{ sealed: number; opened: number }>;
  joinRoom(room: Room, member: Member, now: string): Promise<boolean>;
  saveWishlist(roomId: string, userId: string, wishlist: string[]): Promise<boolean>;
  dropLobbyMember(roomId: string, hostId: string, memberId: string): Promise<boolean>;
}
export interface RoomsDeps { repo: RoomsRepository; now?: () => Date; id?: () => string; inviteCode?: () => string }
export interface ApiResult { statusCode: number; body: Record<string, unknown> }
