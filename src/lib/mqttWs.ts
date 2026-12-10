/**
 * Zero-dependency browser MQTT 3.1.1 over WebSocket binary codec & client.
 * Used exclusively for ephemeral WebRTC SDP/ICE signaling across public WSS brokers.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeRemainingLength(length: number): number[] {
  const bytes: number[] = [];
  let x = length;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 128;
    bytes.push(encodedByte);
  } while (x > 0);
  return bytes;
}

function encodeUtf8Field(str: string): Uint8Array {
  const bytes = textEncoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

export function encodeConnectPacket(clientId: string, keepAliveSec = 45): Uint8Array {
  const protocolName = encodeUtf8Field("MQTT");
  const clientField = encodeUtf8Field(clientId);
  const varHeaderAndPayloadLen = protocolName.length + 4 + clientField.length;
  const remLen = encodeRemainingLength(varHeaderAndPayloadLen);
  const packet = new Uint8Array(1 + remLen.length + varHeaderAndPayloadLen);
  let offset = 0;
  packet[offset++] = 0x10; // CONNECT
  for (const b of remLen) packet[offset++] = b;
  packet.set(protocolName, offset);
  offset += protocolName.length;
  packet[offset++] = 0x04; // Protocol level 4 (3.1.1)
  packet[offset++] = 0x02; // Clean session
  packet[offset++] = (keepAliveSec >> 8) & 0xff;
  packet[offset++] = keepAliveSec & 0xff;
  packet.set(clientField, offset);
  return packet;
}

export function encodeSubscribePacket(packetId: number, topic: string): Uint8Array {
  const topicField = encodeUtf8Field(topic);
  const bodyLen = 2 + topicField.length + 1;
  const remLen = encodeRemainingLength(bodyLen);
  const packet = new Uint8Array(1 + remLen.length + bodyLen);
  let offset = 0;
  packet[offset++] = 0x82; // SUBSCRIBE (QoS 1 required by spec)
  for (const b of remLen) packet[offset++] = b;
  packet[offset++] = (packetId >> 8) & 0xff;
  packet[offset++] = packetId & 0xff;
  packet.set(topicField, offset);
  offset += topicField.length;
  packet[offset] = 0x00; // Requested QoS 0
  return packet;
}

export function encodePublishPacket(topic: string, payload: string): Uint8Array {
  const topicField = encodeUtf8Field(topic);
  const payloadBytes = textEncoder.encode(payload);
  const bodyLen = topicField.length + payloadBytes.length;
  const remLen = encodeRemainingLength(bodyLen);
  const packet = new Uint8Array(1 + remLen.length + bodyLen);
  let offset = 0;
  packet[offset++] = 0x30; // PUBLISH QoS 0
  for (const b of remLen) packet[offset++] = b;
  packet.set(topicField, offset);
  offset += topicField.length;
  packet.set(payloadBytes, offset);
  return packet;
}

export interface ParsedMqttPacket {
  packetType: number;
  topic?: string;
  payload?: string;
}

export function decodeMqttBuffer(chunk: Uint8Array): ParsedMqttPacket[] {
  const results: ParsedMqttPacket[] = [];
  let pos = 0;
  while (pos < chunk.length) {
    const header = chunk[pos++];
    const packetType = (header >> 4) & 0x0f;
    let multiplier = 1;
    let remLen = 0;
    let encodedByte = 0;
    do {
      if (pos >= chunk.length) return results;
      encodedByte = chunk[pos++];
      remLen += (encodedByte & 127) * multiplier;
      multiplier *= 128;
    } while ((encodedByte & 128) !== 0);

    const end = pos + remLen;
    if (end > chunk.length) break;

    if (packetType === 3) {
      // PUBLISH
      const qos = (header >> 1) & 0x03;
      const topicLen = (chunk[pos] << 8) | chunk[pos + 1];
      const topicStart = pos + 2;
      const topicEnd = topicStart + topicLen;
      const topic = textDecoder.decode(chunk.subarray(topicStart, topicEnd));
      const payloadStart = qos > 0 ? topicEnd + 2 : topicEnd;
      const payload = textDecoder.decode(chunk.subarray(payloadStart, end));
      results.push({ packetType, topic, payload });
    } else {
      results.push({ packetType });
    }
    pos = end;
  }
  return results;
}

export class MqttWsClient {
  private ws: WebSocket | null = null;
  private keepAliveTimer: number | null = null;
  private packetCounter = 1;
  private closed = false;
  public connected = false;

  constructor(
    private readonly url: string,
    private readonly topic: string,
    private readonly clientId: string,
    private readonly onMessage: (payload: string) => void,
    private readonly onStatus?: (connected: boolean) => void,
  ) {}

  connect(): void {
    if (this.closed) return;
    try {
      const ws = new WebSocket(this.url, "mqtt");
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      ws.onopen = () => {
        ws.send(encodeConnectPacket(this.clientId));
      };

      ws.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        const packets = decodeMqttBuffer(new Uint8Array(ev.data));
        for (const pkt of packets) {
          if (pkt.packetType === 2) {
            // CONNACK
            this.connected = true;
            this.onStatus?.(true);
            ws.send(encodeSubscribePacket(this.packetCounter++, this.topic));
            this.startKeepAlive();
          } else if (pkt.packetType === 3 && pkt.payload !== undefined) {
            this.onMessage(pkt.payload);
          }
        }
      };

      ws.onerror = () => {
        this.connected = false;
        this.onStatus?.(false);
      };

      ws.onclose = () => {
        this.connected = false;
        this.stopKeepAlive();
        this.onStatus?.(false);
      };
    } catch {
      this.connected = false;
      this.onStatus?.(false);
    }
  }

  publish(payload: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) {
      return false;
    }
    this.ws.send(encodePublishPacket(this.topic, payload));
    return true;
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(new Uint8Array([0xc0, 0x00]));
      }
    }, 25_000);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  close(): void {
    this.closed = true;
    this.stopKeepAlive();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(new Uint8Array([0xe0, 0x00])); // DISCONNECT
        }
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.connected = false;
  }
}
