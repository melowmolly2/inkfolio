export type CollabRole = 'edit' | 'view';

export interface CollabViewport {
  pageId: string;
  scrollRatioY: number;
  zoom: number;
}

export interface RemotePeerState {
  clientId: number;
  name: string;
  color: string;
  pageId: string;
  x: number;
  y: number;
  activePoints?: Array<{ x: number; y: number }>;
  role?: CollabRole;
  isPresenter?: boolean;
  viewport?: CollabViewport;
  updatedAt: number;
}

export type CollabStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface CollabSessionInfo {
  roomId: string;
  key: string;
  shareUrl: string;
  readOnlyShareUrl: string;
  role: CollabRole;
  isPresenter: boolean;
  followingPresenterId: number | null;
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

type ViewportSender = (notebookId: string, viewport: CollabViewport) => void;

let activeCursorSender: CursorSender | null = null;
let activeViewportSender: ViewportSender | null = null;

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

export function registerCollabViewportSender(sender: ViewportSender | null): void {
  activeViewportSender = sender;
}

export function emitCollabViewport(notebookId: string, viewport: CollabViewport): void {
  activeViewportSender?.(notebookId, viewport);
}
