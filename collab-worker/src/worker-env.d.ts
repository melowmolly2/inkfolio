interface DurableObjectId {
  toString(): string;
}

interface DurableObjectStub {
  fetch(request: Request): Promise<Response>;
}

interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}

interface DurableObjectState {
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
}

interface DurableObject {
  fetch(request: Request): Promise<Response>;
  webSocketMessage?(ws: WebSocket, message: ArrayBuffer | string): Promise<void>;
  webSocketClose?(ws: WebSocket, code: number, reason: string): Promise<void>;
  webSocketError?(ws: WebSocket): Promise<void>;
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
  [Symbol.iterator](): IterableIterator<WebSocket>;
}

interface ResponseInit {
  webSocket?: WebSocket;
}
