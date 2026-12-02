import { QueueServerMessage, type QueueEntryView, type BoothPublicView, type EventTheme } from "@qrlt/protocol";

/**
 * The booth queue connection (/queue WebSocket), as the web queue page has.
 * Reconnects by itself; the runtime holds the state and does the buzzing.
 */
export interface QueueSnapshot {
  token: string | null;
  entry: QueueEntryView | null;
  booth: BoothPublicView;
  eventName: string;
  /** The event's look. */
  theme?: EventTheme;
}

export class QueueConnection {
  private ws: WebSocket | null = null;
  private retry = 0;
  private closed = false;

  constructor(
    private origin: string,
    private eventId: string,
    private hello: () => Promise<{ token: string | null; profileTokens: string[]; pushToken: string | null }>,
    private onState: (s: QueueSnapshot) => void,
    private onError: (message: string) => void,
    private onLink: (connected: boolean) => void,
  ) {
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    const ws = new WebSocket(`${this.origin.replace(/^http/, "ws")}/queue`);
    this.ws = ws;
    ws.onopen = async () => {
      this.retry = 0;
      this.onLink(true);
      const h = await this.hello();
      ws.send(JSON.stringify({ type: "hello", eventId: this.eventId, ...h }));
    };
    ws.onmessage = (ev) => {
      let m: QueueServerMessage;
      try {
        const r = QueueServerMessage.safeParse(JSON.parse(String(ev.data)));
        if (!r.success) return;
        m = r.data;
      } catch {
        return;
      }
      if (m.type === "error") this.onError(m.message);
      else this.onState(m);
    };
    ws.onclose = () => {
      this.onLink(false);
      if (!this.closed) setTimeout(() => this.connect(), Math.min(8000, 500 * 2 ** this.retry++));
    };
  }

  send(m: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}
