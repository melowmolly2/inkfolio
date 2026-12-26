export interface RemotePeerState {
  clientId: number;
  name: string;
  color: string;
  pageId: string;
  x: number;
  y: number;
  activePoints?: Array<{ x: number; y: number }>;
  updatedAt: number;
}

export type CollabStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface CollabSessionInfo {
  roomId: string;
  key: string;
  shareUrl: string;
  notebookId: string;
  relayUrl: string;
  status: CollabStatus;
  peerCount: number;
  localClientId: number;
  localName: string;
  localColor: string;
}

type CursorSender = (
  notebookId: string,
  pageId: string,
  x: number,
  y: number,
  activePoints?: Array<{ x: number; y: number }>
) => void;

let activeCursorSender: CursorSender | null = null;

export function registerCollabCursorSender(sender: CursorSender | null): void {
  activeCursorSender = sender;
}

export function emitCollabCursor(
  notebookId: string,
  pageId: string,
  x: number,
  y: number,
  activePoints?: Array<{ x: number; y: number }>
): void {
  activeCursorSender?.(notebookId, pageId, x, y, activePoints);
}
