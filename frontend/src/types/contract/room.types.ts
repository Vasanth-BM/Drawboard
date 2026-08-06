/**
 * AUTO-GENERATED — DO NOT EDIT.
 *
 * Mirrored from backend/src/shared/types by scripts/sync-contract.mjs.
 * Change the backend copy and re-run `npm run sync:contract` from the repo root.
 */

/** Room + participant projections shared between REST, WebSocket and client. */

export type ParticipantRoleName = 'OWNER' | 'EDITOR' | 'VIEWER';
export type RoomVisibilityName = 'PUBLIC' | 'PRIVATE';

export interface PublicUser {
  id: string;
  displayName: string;
  color: string;
  isAnonymous: boolean;
}

export interface PublicParticipant {
  id: string;
  userId: string;
  displayName: string;
  color: string;
  role: ParticipantRoleName;
  isActive: boolean;
  joinedAt: string;
}

export interface PublicRoom {
  id: string;
  code: string;
  name: string;
  visibility: RoomVisibilityName;
  isProtected: boolean;
  maxParticipants: number;
  participantCount: number;
  activeParticipantCount: number;
  strokeSequence: number;
  ownerId: string | null;
  lastActivityAt: string;
  createdAt: string;
}
