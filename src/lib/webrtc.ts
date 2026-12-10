import {
  decryptChunk,
  decryptText,
  deriveSessionKey,
  encryptChunk,
  encryptText,
  sha256Hex,
} from "./crypto";
import {
  ControlMessage,
  decodeChunkFrame,
  encodeChunkFrame,
} from "./protocol";
import { SignalEnvelope, SignalingBus } from "./signaling";

export type ConnectionPhase =
  | "searching"
  | "handshaking"
  | "connected"
  | "beaming"
  | "disconnected";

export interface TelemetrySnapshot {
  phase: ConnectionPhase;
  relayCount: number;
  remotePeerId: string | null;
  remoteLabel: string | null;
  iceRoute: string;
  rttMs: number | null;
  instantBps: number;
  emaBps: number;
  bytesSent: number;
  bytesReceived: number;
  encrypted: boolean;
  fingerprint: string;
  remoteTyping: boolean;
}

export interface TransferItem {
  id: number;
  direction: "send" | "receive";
  name: string;
  size: number;
  mime: string;
  totalChunks: number;
  completedChunks: number;
  status: "hashing" | "active" | "verifying" | "done" | "error";
  bps: number;
  etaSec: number;
  sha256: string;
  verified?: boolean;
  objectUrl?: string;
  previewText?: string;
  error?: string;
}

interface IncomingBuffer {
  meta: Extract<ControlMessage, { kind: "file-meta" }>;
  chunks: Uint8Array[];
  receivedCount: number;
  receivedBytes: number;
  startedAt: number;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

const CHUNK_SIZE = 64 * 1024; // 64 KB optimal WebRTC DataChannel payload
const HIGH_WATER_MARK = 512 * 1024;
const LOW_WATER_MARK = 192 * 1024;

export class WarpBeamEngine {
  public readonly peerId: string;
  private readonly deviceLabel: string;
  private signaling: SignalingBus | null = null;
  private pc: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private ctrlChannel: RTCDataChannel | null = null;
  private remotePeerId: string | null = null;
  private remoteLabel: string | null = null;
  private iceQueue: RTCIceCandidateInit[] = [];
  private presenceTimer: number | null = null;
  private telemetryTimer: number | null = null;
  private pingSentAt = 0;

  private sessionKey: CryptoKey | null = null;
  private fingerprint = "DTLS";
  private phase: ConnectionPhase = "searching";
  private relayCount = 0;
  private iceRoute = "Detecting";
  private rttMs: number | null = null;
  private bytesSent = 0;
  private bytesReceived = 0;
  private prevTotalBytes = 0;
  private prevSampleTs = performance.now();
  private instantBps = 0;
  private emaBps = 0;
  private remoteTyping = false;

  private nextFileId = 1;
  private activeTransfers = new Map<number, TransferItem>();
  private incomingFiles = new Map<number, IncomingBuffer>();
  private destroyed = false;

  constructor(
    private roomId: string,
    passphrase: string,
    private readonly callbacks: {
      onTelemetry: (snap: TelemetrySnapshot) => void;
      onTransfers: (items: TransferItem[]) => void;
      onClipboard: (text: string, lang: string) => void;
      onLog: (msg: string) => void;
    },
  ) {
    this.peerId = `p_${Math.random().toString(36).slice(2, 10)}`;
    this.deviceLabel = detectDeviceLabel();
    void this.init(passphrase);
  }

  private async init(passphrase: string): Promise<void> {
    const derived = await deriveSessionKey(this.roomId, passphrase);
    this.sessionKey = derived.key;
    this.fingerprint = derived.fingerprint;
    if (this.destroyed) return;

    this.signaling = new SignalingBus(
      this.roomId,
      this.peerId,
      (msg) => void this.handleSignal(msg),
      (count) => {
        this.relayCount = count;
        this.emitTelemetry();
      },
    );
    this.signaling.start();
    this.callbacks.onLog(
      `Node ${this.peerId} joined room ${this.roomId} (${this.sessionKey ? "AES-256-GCM" : "WebRTC DTLS"})`,
    );

    this.presenceTimer = window.setInterval(() => {
      if (this.phase === "searching" && !this.destroyed) {
        this.signaling?.send({ kind: "presence" });
      }
    }, 1500);
    this.signaling.send({ kind: "presence" });

    this.telemetryTimer = window.setInterval(() => {
      void this.sampleTelemetry();
    }, 400);
    this.emitTelemetry();
  }

  async updatePassphrase(passphrase: string): Promise<void> {
    const derived = await deriveSessionKey(this.roomId, passphrase);
    this.sessionKey = derived.key;
    this.fingerprint = derived.fingerprint;
    this.sendControl({
      kind: "hello",
      peerId: this.peerId,
      deviceLabel: this.deviceLabel,
      encrypted: Boolean(this.sessionKey),
      fingerprint: this.fingerprint,
    });
    this.emitTelemetry();
  }

  private createPeerConnection(targetPeerId: string): RTCPeerConnection {
    if (this.pc) {
      this.pc.close();
    }
    this.remotePeerId = targetPeerId;
    this.iceQueue = [];
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.remotePeerId) {
        this.signaling?.send({
          kind: "ice",
          targetId: this.remotePeerId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this.phase = "searching";
        this.callbacks.onLog("Peer connection closed — listening for reconnect");
        this.emitTelemetry();
      }
    };

    pc.ondatachannel = (ev) => {
      this.attachChannel(ev.channel);
    };

    return pc;
  }

  private attachChannel(channel: RTCDataChannel): void {
    if (channel.label === "warpbeam-data") {
      channel.binaryType = "arraybuffer";
      channel.bufferedAmountLowThreshold = LOW_WATER_MARK;
      this.dataChannel = channel;
      channel.onopen = () => {
        this.phase = "connected";
        this.callbacks.onLog(`Quantum DataChannel open with ${this.remotePeerId}`);
        this.emitTelemetry();
      };
      channel.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          void this.handleBinaryFrame(ev.data);
        }
      };
      channel.onclose = () => {
        this.phase = "searching";
        this.emitTelemetry();
      };
    } else if (channel.label === "warpbeam-ctrl") {
      this.ctrlChannel = channel;
      channel.onopen = () => {
        this.sendControl({
          kind: "hello",
          peerId: this.peerId,
          deviceLabel: this.deviceLabel,
          encrypted: Boolean(this.sessionKey),
          fingerprint: this.fingerprint,
        });
      };
      channel.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          void this.handleControl(JSON.parse(ev.data) as ControlMessage);
        }
      };
    }
  }

  private async handleSignal(msg: SignalEnvelope): Promise<void> {
    if (msg.kind === "presence") {
      if (this.phase === "connected" || this.phase === "beaming") return;
      if (this.peerId > msg.senderId) {
        // Deterministic initiator
        if (this.phase === "handshaking" && this.remotePeerId === msg.senderId) return;
        this.phase = "handshaking";
        this.emitTelemetry();
        const pc = this.createPeerConnection(msg.senderId);
        const dc = pc.createDataChannel("warpbeam-data", { ordered: true });
        const ctrl = pc.createDataChannel("warpbeam-ctrl", { ordered: true });
        this.attachChannel(dc);
        this.attachChannel(ctrl);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.signaling?.send({
          kind: "offer",
          targetId: msg.senderId,
          sdp: pc.localDescription ?? offer,
        });
        this.callbacks.onLog(`Initiated WebRTC handshake → ${msg.senderId}`);
      }
      return;
    }

    if (msg.kind === "offer" && msg.sdp) {
      this.phase = "handshaking";
      this.emitTelemetry();
      const pc = this.createPeerConnection(msg.senderId);
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      for (const cand of this.iceQueue) {
        await pc.addIceCandidate(cand);
      }
      this.iceQueue = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.signaling?.send({
        kind: "answer",
        targetId: msg.senderId,
        sdp: pc.localDescription ?? answer,
      });
      this.callbacks.onLog(`Accepted WebRTC offer ← ${msg.senderId}`);
      return;
    }

    if (msg.kind === "answer" && msg.sdp && this.pc) {
      if (this.pc.signalingState === "have-local-offer") {
        await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        for (const cand of this.iceQueue) {
          await this.pc.addIceCandidate(cand);
        }
        this.iceQueue = [];
      }
      return;
    }

    if (msg.kind === "ice" && msg.candidate) {
      if (this.pc && this.pc.remoteDescription) {
        await this.pc.addIceCandidate(msg.candidate).catch(() => undefined);
      } else {
        this.iceQueue.push(msg.candidate);
      }
    }
  }

  /** Manual serverless SDP offer creation for offline/airgapped pairing */
  async createManualOffer(): Promise<string> {
    this.phase = "handshaking";
    this.emitTelemetry();
    const pc = this.createPeerConnection("manual-peer");
    const dc = pc.createDataChannel("warpbeam-data", { ordered: true });
    const ctrl = pc.createDataChannel("warpbeam-ctrl", { ordered: true });
    this.attachChannel(dc);
    this.attachChannel(ctrl);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    return btoa(JSON.stringify(pc.localDescription));
  }

  async acceptManualOffer(encodedOffer: string): Promise<string> {
    const sdp = JSON.parse(atob(encodedOffer.trim())) as RTCSessionDescriptionInit;
    this.phase = "handshaking";
    this.emitTelemetry();
    const pc = this.createPeerConnection("manual-peer");
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc);
    return btoa(JSON.stringify(pc.localDescription));
  }

  async acceptManualAnswer(encodedAnswer: string): Promise<void> {
    if (!this.pc) throw new Error("Create an offer first.");
    const sdp = JSON.parse(atob(encodedAnswer.trim())) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
  }

  private sendControl(msg: ControlMessage): void {
    if (this.ctrlChannel && this.ctrlChannel.readyState === "open") {
      this.ctrlChannel.send(JSON.stringify(msg));
    }
  }

  async syncClipboard(text: string, lang: string): Promise<void> {
    if (!this.ctrlChannel || this.ctrlChannel.readyState !== "open") return;
    if (this.sessionKey) {
      const enc = await encryptText(this.sessionKey, text);
      this.sendControl({
        kind: "clipboard",
        text: "",
        lang,
        ts: Date.now(),
        encrypted: true,
        ivB64: enc.ivB64,
        cipherB64: enc.cipherB64,
      });
    } else {
      this.sendControl({ kind: "clipboard", text, lang, ts: Date.now() });
    }
  }

  sendTyping(active: boolean): void {
    this.sendControl({ kind: "typing", active });
  }

  async sendFiles(files: FileList | File[]): Promise<void> {
    const list = Array.from(files);
    for (const file of list) {
      await this.sendSingleFile(file);
    }
  }

  private async sendSingleFile(file: File): Promise<void> {
    if (!this.dataChannel || this.dataChannel.readyState !== "open") {
      throw new Error("Wait for a peer to connect before beaming files.");
    }

    const fileId = this.nextFileId++;
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const item: TransferItem = {
      id: fileId,
      direction: "send",
      name: file.name,
      size: file.size,
      mime: file.type || "application/octet-stream",
      totalChunks,
      completedChunks: 0,
      status: "hashing",
      bps: 0,
      etaSec: 0,
      sha256: "",
    };
    this.activeTransfers.set(fileId, item);
    this.emitTransfers();

    const buffer = await file.arrayBuffer();
    const digest = await sha256Hex(buffer);
    item.sha256 = digest;
    item.status = "active";
    this.phase = "beaming";
    this.emitTransfers();
    this.emitTelemetry();

    this.sendControl({
      kind: "file-meta",
      fileId,
      name: file.name,
      size: file.size,
      mime: item.mime,
      totalChunks,
      chunkSize: CHUNK_SIZE,
      sha256: digest,
      encrypted: Boolean(this.sessionKey),
    });

    const bytes = new Uint8Array(buffer);
    const startMs = performance.now();

    for (let idx = 0; idx < totalChunks; idx++) {
      if (this.destroyed || this.dataChannel.readyState !== "open") {
        item.status = "error";
        item.error = "Channel closed mid-transfer";
        this.emitTransfers();
        return;
      }

      if (this.dataChannel.bufferedAmount > HIGH_WATER_MARK) {
        await waitForBufferDrain(this.dataChannel);
      }

      const slice = bytes.subarray(idx * CHUNK_SIZE, (idx + 1) * CHUNK_SIZE);
      const payload = this.sessionKey ? await encryptChunk(this.sessionKey, slice) : slice;
      const frame = encodeChunkFrame(fileId, idx, totalChunks, payload);
      this.dataChannel.send(frame);

      this.bytesSent += frame.byteLength;
      item.completedChunks = idx + 1;
      const elapsedSec = Math.max((performance.now() - startMs) / 1000, 0.01);
      const bytesDone = Math.min((idx + 1) * CHUNK_SIZE, file.size);
      item.bps = bytesDone / elapsedSec;
      item.etaSec = item.bps > 0 ? Math.max(0, (file.size - bytesDone) / item.bps) : 0;

      if (idx % 4 === 0 || idx === totalChunks - 1) {
        this.emitTransfers();
      }
    }

    item.status = "verifying";
    this.phase = "connected";
    this.emitTransfers();
    this.emitTelemetry();
    this.callbacks.onLog(`Sent ${file.name} (${totalChunks} chunks) — awaiting SHA-256 ACK`);
  }

  private async handleControl(msg: ControlMessage): Promise<void> {
    switch (msg.kind) {
      case "hello":
        this.remoteLabel = msg.deviceLabel;
        this.emitTelemetry();
        break;
      case "ping":
        this.sendControl({ kind: "pong", ts: msg.ts });
        break;
      case "pong":
        this.rttMs = Math.max(1, Math.round(performance.now() - this.pingSentAt));
        this.emitTelemetry();
        break;
      case "typing":
        this.remoteTyping = msg.active;
        this.emitTelemetry();
        break;
      case "clipboard": {
        let text = msg.text;
        if (msg.encrypted && msg.ivB64 && msg.cipherB64 && this.sessionKey) {
          try {
            text = await decryptText(this.sessionKey, msg.ivB64, msg.cipherB64);
          } catch {
            this.callbacks.onLog("Failed to decrypt clipboard sync (passphrase mismatch?)");
            return;
          }
        }
        this.callbacks.onClipboard(text, msg.lang);
        break;
      }
      case "file-meta": {
        this.phase = "beaming";
        this.incomingFiles.set(msg.fileId, {
          meta: msg,
          chunks: new Array<Uint8Array>(msg.totalChunks),
          receivedCount: 0,
          receivedBytes: 0,
          startedAt: performance.now(),
        });
        this.activeTransfers.set(100_000 + msg.fileId, {
          id: 100_000 + msg.fileId,
          direction: "receive",
          name: msg.name,
          size: msg.size,
          mime: msg.mime,
          totalChunks: msg.totalChunks,
          completedChunks: 0,
          status: "active",
          bps: 0,
          etaSec: 0,
          sha256: msg.sha256,
        });
        this.emitTransfers();
        this.emitTelemetry();
        break;
      }
      case "file-ack": {
        const item = this.activeTransfers.get(msg.fileId);
        if (item) {
          item.status = msg.verified ? "done" : "error";
          item.verified = msg.verified;
          if (!msg.verified) item.error = "SHA-256 mismatch";
          this.emitTransfers();
          this.callbacks.onLog(
            `Peer verified ${item.name} (${msg.verified ? "SHA-256 MATCH ✓" : "HASH MISMATCH"})`,
          );
        }
        break;
      }
    }
  }

  private async handleBinaryFrame(buf: ArrayBuffer): Promise<void> {
    this.bytesReceived += buf.byteLength;
    const frame = decodeChunkFrame(buf);
    const incoming = this.incomingFiles.get(frame.fileId);
    if (!incoming) return;

    let plain = frame.payload;
    if (incoming.meta.encrypted) {
      if (!this.sessionKey) {
        const uiItem = this.activeTransfers.get(100_000 + frame.fileId);
        if (uiItem) {
          uiItem.status = "error";
          uiItem.error = "Passphrase required to decrypt";
          this.emitTransfers();
        }
        return;
      }
      plain = await decryptChunk(this.sessionKey, frame.payload);
    }

    incoming.chunks[frame.chunkIndex] = plain;
    incoming.receivedCount += 1;
    incoming.receivedBytes += plain.byteLength;

    const uiItem = this.activeTransfers.get(100_000 + frame.fileId);
    if (uiItem) {
      const elapsedSec = Math.max((performance.now() - incoming.startedAt) / 1000, 0.01);
      uiItem.completedChunks = incoming.receivedCount;
      uiItem.bps = incoming.receivedBytes / elapsedSec;
      uiItem.etaSec =
        uiItem.bps > 0 ? Math.max(0, (incoming.meta.size - incoming.receivedBytes) / uiItem.bps) : 0;

      if (incoming.receivedCount >= incoming.meta.totalChunks) {
        uiItem.status = "verifying";
        this.emitTransfers();

        const assembled = new Uint8Array(incoming.meta.size);
        let offset = 0;
        for (const chunk of incoming.chunks) {
          if (!chunk) continue;
          assembled.set(chunk, offset);
          offset += chunk.byteLength;
        }

        const actualHash = await sha256Hex(assembled);
        const verified = actualHash === incoming.meta.sha256;
        const blob = new Blob([assembled], { type: incoming.meta.mime });
        uiItem.objectUrl = URL.createObjectURL(blob);
        uiItem.verified = verified;
        uiItem.status = verified ? "done" : "error";
        if (!verified) uiItem.error = "SHA-256 verification failed";

        if (
          incoming.meta.mime.startsWith("text/") ||
          /\.(json|ts|tsx|js|py|md|csv|txt|yml)$/i.test(incoming.meta.name)
        ) {
          if (assembled.byteLength <= 64 * 1024) {
            uiItem.previewText = new TextDecoder().decode(assembled);
          }
        }

        this.sendControl({
          kind: "file-ack",
          fileId: frame.fileId,
          verified,
          sha256: actualHash,
          elapsedMs: Math.round(performance.now() - incoming.startedAt),
        });

        this.incomingFiles.delete(frame.fileId);
        this.phase = "connected";
        this.emitTelemetry();
        this.callbacks.onLog(
          `Received ${incoming.meta.name} (${verified ? "SHA-256 VERIFIED ✓" : "CORRUPT"})`,
        );
      }

      this.emitTransfers();
    }
  }

  private async sampleTelemetry(): Promise<void> {
    if (this.destroyed) return;
    const now = performance.now();
    const dt = Math.max((now - this.prevSampleTs) / 1000, 0.05);
    const total = this.bytesSent + this.bytesReceived;
    const delta = Math.max(0, total - this.prevTotalBytes);
    this.instantBps = delta / dt;
    this.emaBps = this.emaBps === 0 ? this.instantBps : 0.35 * this.instantBps + 0.65 * this.emaBps;
    this.prevTotalBytes = total;
    this.prevSampleTs = now;

    if (this.ctrlChannel?.readyState === "open") {
      this.pingSentAt = now;
      this.sendControl({ kind: "ping", ts: Date.now() });
    }

    if (this.pc && (this.phase === "connected" || this.phase === "beaming")) {
      try {
        const stats = await this.pc.getStats();
        let activePair: { localCandidateId?: string } | null = null;
        const locals = new Map<string, string>();
        stats.forEach((report) => {
          if (report.type === "candidate-pair" && report.state === "succeeded") {
            activePair = report as { localCandidateId?: string };
          } else if (report.type === "local-candidate") {
            locals.set(report.id, (report as { candidateType?: string }).candidateType ?? "host");
          }
        });
        if (activePair && (activePair as { localCandidateId?: string }).localCandidateId) {
          const cType = locals.get((activePair as { localCandidateId: string }).localCandidateId);
          if (cType === "host") this.iceRoute = "Direct LAN / Host";
          else if (cType === "srflx" || cType === "prflx") this.iceRoute = "STUN Direct NAT";
          else if (cType === "relay") this.iceRoute = "TURN Relay";
        }
      } catch {
        // ignore stats error
      }
    }

    this.emitTelemetry();
  }

  private emitTelemetry(): void {
    this.callbacks.onTelemetry({
      phase: this.phase,
      relayCount: this.relayCount,
      remotePeerId: this.remotePeerId,
      remoteLabel: this.remoteLabel,
      iceRoute: this.iceRoute,
      rttMs: this.rttMs,
      instantBps: this.instantBps,
      emaBps: this.emaBps,
      bytesSent: this.bytesSent,
      bytesReceived: this.bytesReceived,
      encrypted: Boolean(this.sessionKey),
      fingerprint: this.fingerprint,
      remoteTyping: this.remoteTyping,
    });
  }

  private emitTransfers(): void {
    const list = Array.from(this.activeTransfers.values()).sort((a, b) => b.id - a.id);
    this.callbacks.onTransfers(list);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.presenceTimer !== null) window.clearInterval(this.presenceTimer);
    if (this.telemetryTimer !== null) window.clearInterval(this.telemetryTimer);
    this.signaling?.close();
    this.dataChannel?.close();
    this.ctrlChannel?.close();
    this.pc?.close();
  }
}

function waitForBufferDrain(dc: RTCDataChannel): Promise<void> {
  return new Promise((resolve) => {
    const onLow = () => {
      dc.removeEventListener("bufferedamountlow", onLow);
      resolve();
    };
    dc.addEventListener("bufferedamountlow", onLow);
    setTimeout(() => {
      dc.removeEventListener("bufferedamountlow", onLow);
      resolve();
    }, 150);
  });
}

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, 1800);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") {
        window.clearTimeout(timer);
        resolve();
      }
    };
  });
}

function detectDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "Android Node";
  if (/iPhone|iPad/i.test(ua)) return "iOS Node";
  if (/Mac/i.test(ua)) return "macOS Studio";
  if (/Windows/i.test(ua)) return "Windows Rig";
  if (/Linux/i.test(ua)) return "Linux Terminal";
  return "Browser Peer";
}
