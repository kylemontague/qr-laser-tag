import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { ClientMessageBody, ServerMessage, parseServerMessage } from "@qrlt/protocol";

/** Tiny protocol client used by the e2e test and the practice-dummy bot. */
export class TestClient {
  ws: WebSocket;
  inbox: ServerMessage[] = [];
  private waiters: Array<() => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", (raw) => {
      const r = parseServerMessage(raw.toString());
      if (r.ok) {
        this.inbox.push(r.msg);
        this.waiters.splice(0).forEach((w) => w());
      }
    });
  }
  open() {
    return new Promise<void>((res, rej) => {
      this.ws.once("open", () => res());
      this.ws.once("error", rej);
    });
  }
  send(body: ClientMessageBody) {
    this.ws.send(JSON.stringify({ v: 1, id: randomUUID(), ...body }));
  }
  async waitFor<T extends ServerMessage["type"]>(
    type: T,
    pred: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true,
    timeoutMs = 3000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = this.inbox.find((m): m is Extract<ServerMessage, { type: T }> => m.type === type && pred(m as never));
      if (hit) {
        this.inbox.splice(this.inbox.indexOf(hit), 1);
        return hit;
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for ${type}`);
      await new Promise<void>((res) => {
        const t = setTimeout(res, left);
        this.waiters.push(() => {
          clearTimeout(t);
          res();
        });
      });
    }
  }
  close() {
    this.ws.close();
  }
}
