import { describe, expect, it } from "vitest";
import {
  decodeChunkFrame,
  encodeChunkFrame,
  formatBytes,
  formatMbps,
  FrameType,
} from "../src/lib/protocol";
import {
  decodeMqttBuffer,
  encodeConnectPacket,
  encodePublishPacket,
  encodeRemainingLength,
  encodeSubscribePacket,
} from "../src/lib/mqttWs";
import { decryptChunk, deriveSessionKey, encryptChunk, sha256Hex } from "../src/lib/crypto";

describe("WarpBeam binary framing protocol", () => {
  it("encodes and decodes chunk frames losslessly", () => {
    const payload = new Uint8Array([10, 20, 30, 40, 255, 0, 77]);
    const encoded = encodeChunkFrame(42, 7, 100, payload);
    const decoded = decodeChunkFrame(encoded);

    expect(decoded.type).toBe(FrameType.FileChunk);
    expect(decoded.fileId).toBe(42);
    expect(decoded.chunkIndex).toBe(7);
    expect(decoded.totalChunks).toBe(100);
    expect(Array.from(decoded.payload)).toEqual(Array.from(payload));
  });

  it("formats throughput and bytes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatMbps(1_250_000)).toBe("10.00 Mbps");
  });
});

describe("MQTT-over-WSS packet codec", () => {
  it("encodes variable remaining lengths per MQTT 3.1.1 spec", () => {
    expect(encodeRemainingLength(64)).toEqual([64]);
    expect(encodeRemainingLength(321)).toEqual([193, 2]);
  });

  it("round-trips PUBLISH packet topic and JSON payload", () => {
    const json = JSON.stringify({ kind: "presence", senderId: "p_test" });
    const pub = encodePublishPacket("warpbeam/v1/NOVA-1234", json);
    const decoded = decodeMqttBuffer(pub);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].packetType).toBe(3);
    expect(decoded[0].topic).toBe("warpbeam/v1/NOVA-1234");
    expect(decoded[0].payload).toBe(json);
  });

  it("produces valid CONNECT and SUBSCRIBE headers", () => {
    const conn = encodeConnectPacket("wb_peer1");
    expect(conn[0]).toBe(0x10);
    const sub = encodeSubscribePacket(1, "warpbeam/v1/NOVA-1234");
    expect(sub[0]).toBe(0x82);
  });
});

describe("WebCrypto AES-256-GCM & SHA-256", () => {
  it("derives deterministic fingerprint and encrypts/decrypts binary chunks", async () => {
    const a = await deriveSessionKey("NOVA-1000", "secret-orbit-key");
    const b = await deriveSessionKey("NOVA-1000", "secret-orbit-key");
    expect(a.key).not.toBeNull();
    expect(a.fingerprint).toBe(b.fingerprint);

    const original = new TextEncoder().encode("WarpBeam P2P payload integrity test");
    const encrypted = await encryptChunk(a.key!, original);
    const decrypted = await decryptChunk(b.key!, encrypted);
    expect(await sha256Hex(decrypted)).toBe(await sha256Hex(original));
  });
});
