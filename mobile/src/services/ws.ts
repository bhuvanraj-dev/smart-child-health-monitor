export interface RealtimeEnvelope {
  event_id: string;
  sequence: number;
  type: string;
  child_id: string | null;
  timestamp: string;
  payload: Record<string, unknown>;
}

export type WsConnectionState = "offline" | "connecting" | "connected" | "reconnecting";

export class MobileRealtimeClient {
  private socket: WebSocket | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private seenIds = new Set<string>();
  private stopped = false;

  constructor(
    private getBaseUrl: () => string,
    private getToken: () => string | null,
    private onEvent: (envelope: RealtimeEnvelope) => void,
    private onStateChange: (state: WsConnectionState) => void
  ) {}

  connect(): void {
    this.stopped = false;
    const token = this.getToken();
    if (!token) {
      this.onStateChange("offline");
      return;
    }
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const wsBase = this.getBaseUrl().replace(/^http/i, "ws");
    const url = `${wsBase}/ws?token=${encodeURIComponent(token)}`;
    this.onStateChange(this.reconnectAttempts > 0 ? "reconnecting" : "connecting");

    const ws = new WebSocket(url);
    this.socket = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.onStateChange("connected");
    };

    ws.onmessage = (event) => {
      try {
        const envelope = JSON.parse(String(event.data)) as RealtimeEnvelope;
        if (envelope.event_id) {
          if (this.seenIds.has(envelope.event_id)) return;
          this.seenIds.add(envelope.event_id);
          if (this.seenIds.size > 400) {
            const oldest = this.seenIds.values().next().value;
            if (oldest) this.seenIds.delete(oldest);
          }
        }
        this.onEvent(envelope);
      } catch {
        // Ignore malformed payloads.
      }
    };

    ws.onclose = (event) => {
      this.socket = null;
      if (this.stopped || event.code === 4401 || !this.getToken()) {
        this.onStateChange("offline");
        return;
      }
      this.reconnectAttempts += 1;
      const delayMs = Math.min(30000, 1000 * Math.pow(2, this.reconnectAttempts - 1));
      this.onStateChange("reconnecting");
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.connect(), delayMs);
    };
  }

  disconnect(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close(1000, "Client disconnected");
      this.socket = null;
    }
    this.onStateChange("offline");
  }
}
