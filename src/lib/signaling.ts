import { MqttWsClient } from "./mqttWs";

export type SignalEnvelope = {
  msgId: string;
  senderId: string;
  targetId?: string;
  kind: "presence" | "offer" | "answer" | "ice";
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};

const PUBLIC_WSS_RELAYS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
];

export class SignalingBus {
  private bc: BroadcastChannel | null = null;
  private relays: MqttWsClient[] = [];
  private seenMsgIds = new Set<string>();
  private closed = false;
  public activeRelays = 0;

  constructor(
    private readonly roomId: string,
    private readonly peerId: string,
    private readonly onSignal: (msg: SignalEnvelope) => void,
    private readonly onRelayChange?: (count: number) => void,
  ) {}

  start(): void {
    const channelName = `warpbeam-room:${this.roomId}`;
    if (typeof BroadcastChannel !== "undefined") {
      this.bc = new BroadcastChannel(channelName);
      this.bc.onmessage = (ev) => {
        if (ev.data && typeof ev.data === "object") {
          this.handleIncoming(ev.data as SignalEnvelope);
        }
      };
    }

    const topic = `warpbeam/v1/signal/${this.roomId}`;
    this.relays = PUBLIC_WSS_RELAYS.map((url, idx) => {
      const client = new MqttWsClient(
        url,
        topic,
        `wb_${this.peerId}_${idx}_${Math.floor(Math.random() * 9999)}`,
        (payload) => {
          try {
            const parsed = JSON.parse(payload) as SignalEnvelope;
            this.handleIncoming(parsed);
          } catch {
            // ignore malformed relay payload
          }
        },
        () => {
          this.activeRelays = this.relays.filter((r) => r.connected).length;
          this.onRelayChange?.(this.activeRelays);
        },
      );
      client.connect();
      return client;
    });
  }

  private handleIncoming(msg: SignalEnvelope): void {
    if (this.closed) return;
    if (!msg.msgId || !msg.senderId || msg.senderId === this.peerId) return;
    if (msg.targetId && msg.targetId !== this.peerId) return;
    if (this.seenMsgIds.has(msg.msgId)) return;
    this.seenMsgIds.add(msg.msgId);
    if (this.seenMsgIds.size > 800) {
      const first = this.seenMsgIds.values().next().value;
      if (first) this.seenMsgIds.delete(first);
    }
    this.onSignal(msg);
  }

  send(partial: Omit<SignalEnvelope, "msgId" | "senderId">): void {
    if (this.closed) return;
    const envelope: SignalEnvelope = {
      ...partial,
      msgId: `${this.peerId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      senderId: this.peerId,
    };
    this.bc?.postMessage(envelope);
    const json = JSON.stringify(envelope);
    for (const relay of this.relays) {
      relay.publish(json);
    }
  }

  close(): void {
    this.closed = true;
    this.bc?.close();
    this.bc = null;
    for (const relay of this.relays) {
      relay.close();
    }
    this.relays = [];
    this.activeRelays = 0;
  }
}
