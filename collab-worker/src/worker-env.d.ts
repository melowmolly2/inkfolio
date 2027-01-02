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

interface DurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(keys: string | string[]): Promise<boolean | number>;
  deleteAll(): Promise<void>;
  setAlarm?(scheduledTime: number | Date): Promise<void>;
}

interface DurableObjectState {
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
  storage?: DurableObjectStorage;
}

interface DurableObject {
  fetch(request: Request): Promise<Response>;
  webSocketMessage?(ws: WebSocket, message: ArrayBuffer | string): Promise<void>;
  webSocketClose?(ws: WebSocket, code: number, reason: string): Promise<void>;
  webSocketError?(ws: WebSocket): Promise<void>;
  alarm?(): Promise<void>;
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
  [Symbol.iterator](): IterableIterator<WebSocket>;
}

interface ResponseInit {
  webSocket?: WebSocket;
}
