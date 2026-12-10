export const FRAME_MAGIC = 0x57; // 'W'

export const enum FrameType {
  FileChunk = 1,
}

export const HEADER_BYTES = 14; // [1 magic][1 type][4 fileId][4 chunkIdx][4 totalChunks]

export interface DecodedFrame {
  type: FrameType;
  fileId: number;
  chunkIndex: number;
  totalChunks: number;
  payload: Uint8Array;
}

export function encodeChunkFrame(
  fileId: number,
  chunkIndex: number,
  totalChunks: number,
  payload: Uint8Array,
): ArrayBuffer {
  const buf = new ArrayBuffer(HEADER_BYTES + payload.byteLength);
  const view = new DataView(buf);
  view.setUint8(0, FRAME_MAGIC);
  view.setUint8(1, FrameType.FileChunk);
  view.setUint32(2, fileId >>> 0, false);
  view.setUint32(6, chunkIndex >>> 0, false);
  view.setUint32(10, totalChunks >>> 0, false);
  new Uint8Array(buf, HEADER_BYTES).set(payload);
  return buf;
}

export function decodeChunkFrame(buffer: ArrayBuffer): DecodedFrame {
  if (buffer.byteLength < HEADER_BYTES) {
    throw new Error(`Frame too small: ${buffer.byteLength} bytes`);
  }
  const view = new DataView(buffer);
  const magic = view.getUint8(0);
  if (magic !== FRAME_MAGIC) {
    throw new Error(`Invalid frame magic: 0x${magic.toString(16)}`);
  }
  const type = view.getUint8(1) as FrameType;
  const fileId = view.getUint32(2, false);
  const chunkIndex = view.getUint32(6, false);
  const totalChunks = view.getUint32(10, false);
  const payload = new Uint8Array(buffer, HEADER_BYTES);
  return { type, fileId, chunkIndex, totalChunks, payload };
}

export type ControlMessage =
  | {
      kind: "hello";
      peerId: string;
      deviceLabel: string;
      encrypted: boolean;
      fingerprint: string;
    }
  | {
      kind: "file-meta";
      fileId: number;
      name: string;
      size: number;
      mime: string;
      totalChunks: number;
      chunkSize: number;
      sha256: string;
      encrypted: boolean;
    }
  | {
      kind: "file-ack";
      fileId: number;
      verified: boolean;
      sha256: string;
      elapsedMs: number;
    }
  | {
      kind: "clipboard";
      text: string;
      lang: string;
      ts: number;
      encrypted?: boolean;
      ivB64?: string;
      cipherB64?: string;
    }
  | {
      kind: "typing";
      active: boolean;
    }
  | {
      kind: "ping";
      ts: number;
    }
  | {
      kind: "pong";
      ts: number;
    };

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatMbps(bytesPerSec: number): string {
  const mbps = (bytesPerSec * 8) / 1_000_000;
  if (mbps < 0.01) return "0.00 Mbps";
  if (mbps >= 100) return `${mbps.toFixed(0)} Mbps`;
  return `${mbps.toFixed(2)} Mbps`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "--";
  if (seconds < 1) return "<1s";
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.ceil(seconds % 60);
  return `${mins}m ${secs}s`;
}

export function generateRoomCode(): string {
  const words = ["NOVA", "FLUX", "QUARK", "PULSE", "PRISM", "AERO", "ORBIT", "VORTEX", "SOLAR", "ZENITH"];
  const word = words[Math.floor(Math.random() * words.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${word}-${num}`;
}
