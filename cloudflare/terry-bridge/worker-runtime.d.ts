/// <reference lib="webworker" />

interface DurableObjectId {}
interface DurableObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}
interface DurableObjectState {
  acceptWebSocket(socket: WebSocket): void;
  getWebSockets(): WebSocket[];
}
declare class WebSocketPair {
  readonly 0: WebSocket;
  readonly 1: WebSocket;
  constructor();
}
interface ResponseInit {
  webSocket?: WebSocket;
}
