import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  KeyRound,
  Lock,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unlock,
  UploadCloud,
  Wifi,
  Zap,
} from "lucide-react";
import { QuantumBeamCanvas } from "./components/QuantumBeamCanvas";
import { QrCodeBox } from "./components/QrCodeBox";
import { ThroughputScope } from "./components/ThroughputScope";
import {
  formatBytes,
  formatDuration,
  formatMbps,
  generateRoomCode,
} from "./lib/protocol";
import {
  TelemetrySnapshot,
  TransferItem,
  WarpBeamEngine,
} from "./lib/webrtc";

function getInitialRoom(): string {
  const params = new URLSearchParams(window.location.search);
  const r = params.get("room")?.trim().toUpperCase();
  return r && /^[A-Z0-9-]{3,24}$/.test(r) ? r : generateRoomCode();
}

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  phase: "searching",
  relayCount: 0,
  remotePeerId: null,
  remoteLabel: null,
  iceRoute: "Detecting",
  rttMs: null,
  instantBps: 0,
  emaBps: 0,
  bytesSent: 0,
  bytesReceived: 0,
  encrypted: false,
  fingerprint: "DTLS",
  remoteTyping: false,
};

export function App() {
  const [roomId, setRoomId] = useState<string>(getInitialRoom);
  const [roomInput, setRoomInput] = useState<string>(roomId);
  const [passphrase, setPassphrase] = useState<string>("");
  const [showPass, setShowPass] = useState(false);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [clipboardText, setClipboardText] = useState<string>(
    `// WarpBeam Live Synced Scratchpad\n// Anything typed here streams over WebRTC DataChannel in real time.\nexport async function beamReady() {\n  return { protocol: "WebRTC-DTLS", cipher: "AES-256-GCM" };\n}\n`,
  );
  const [clipLang, setClipLang] = useState<string>("typescript");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [showSdpModal, setShowSdpModal] = useState(false);
  const [sdpLocal, setSdpLocal] = useState("");
  const [sdpRemote, setSdpRemote] = useState("");
  const [sdpStatus, setSdpStatus] = useState("");

  const engineRef = useRef<WarpBeamEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const pushLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    setLogs((prev) => [`[${ts}] ${msg}`, ...prev].slice(0, 40));
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    window.history.replaceState({}, "", url.toString());

    const engine = new WarpBeamEngine(roomId, passphrase, {
      onTelemetry: setTelemetry,
      onTransfers: setTransfers,
      onClipboard: (text, lang) => {
        setClipboardText(text);
        setClipLang(lang);
      },
      onLog: pushLog,
    });
    engineRef.current = engine;

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  useEffect(() => {
    void engineRef.current?.updatePassphrase(passphrase);
  }, [passphrase]);

  const shareUrl = useMemo(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    return url.toString();
  }, [roomId]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
    if (cleaned.length >= 3) {
      setTransfers([]);
      setTelemetry(INITIAL_TELEMETRY);
      setRoomId(cleaned);
    }
  };

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    try {
      await engineRef.current?.sendFiles(files);
    } catch (err) {
      pushLog(err instanceof Error ? err.message : "Transfer failed");
    }
  };

  const handleSampleBeam = async () => {
    const payload = JSON.stringify(
      {
        app: "WarpBeam Quantum P2P",
        timestamp: new Date().toISOString(),
        room: roomId,
        note: "Real-time SHA-256 verified WebRTC DataChannel payload",
        benchmarkSamples: Array.from({ length: 1200 }, (_, i) => ({
          seq: i,
          latencyMs: Number((2 + Math.sin(i / 10) * 1.1).toFixed(3)),
          entropy: Math.random().toString(36).slice(2, 10),
        })),
      },
      null,
      2,
    );
    const file = new File([payload], `warpbeam-telemetry-${roomId}.json`, {
      type: "application/json",
    });
    await handleFiles([file]);
  };

  const handleClipboardEdit = (next: string) => {
    setClipboardText(next);
    engineRef.current?.sendTyping(true);
    void engineRef.current?.syncClipboard(next, clipLang);
    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = window.setTimeout(() => {
      engineRef.current?.sendTyping(false);
    }, 900);
  };

  const isLinked = telemetry.phase === "connected" || telemetry.phase === "beaming";

  return (
    <div className="min-h-screen text-slate-100">
      {/* Top Studio Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#05070D]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/40 bg-gradient-to-br from-cyan-500/20 via-violet-500/20 to-emerald-500/10 shadow-[0_0_25px_rgba(0,240,255,0.2)]">
              <Zap className="h-5 w-5 text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">WarpBeam</h1>
                <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                  P2P WebRTC
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Zero-server encrypted file, clipboard &amp; code teleport
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <form onSubmit={handleJoinRoom} className="flex items-center gap-1.5">
              <div className="flex items-center rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-1.5">
                <Radio className="mr-2 h-3.5 w-3.5 text-cyan-400" />
                <input
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                  className="w-24 bg-transparent font-mono text-xs font-semibold uppercase tracking-wider text-white outline-none"
                  aria-label="Room Code"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-slate-700/80 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-200"
              >
                Join
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = generateRoomCode();
                  setRoomInput(next);
                  setRoomId(next);
                  setTransfers([]);
                }}
                title="New random room"
                className="rounded-lg border border-slate-700/80 bg-slate-900/80 p-1.5 text-slate-400 transition hover:border-cyan-500/40 hover:text-cyan-300"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </form>

            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 shadow-[0_0_20px_rgba(0,240,255,0.15)] transition hover:bg-cyan-500/25"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open Twin Tab (Test Live P2P)
            </a>

            <button
              type="button"
              onClick={() => setShowSdpModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-violet-400/50 hover:text-violet-200"
            >
              <Terminal className="h-3.5 w-3.5" />
              Offline SDP
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {/* Live Telemetry Strip */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <StatPill
            icon={<Wifi className="h-4 w-4 text-cyan-400" />}
            label="Link Status"
            value={isLinked ? "CONNECTED" : telemetry.phase.toUpperCase()}
            accent={isLinked ? "text-emerald-300" : "text-amber-300"}
          />
          <StatPill
            icon={<Activity className="h-4 w-4 text-violet-400" />}
            label="RTT Latency"
            value={telemetry.rttMs !== null ? `${telemetry.rttMs} ms` : "--"}
          />
          <StatPill
            icon={<Zap className="h-4 w-4 text-cyan-300" />}
            label="Live Speed"
            value={formatMbps(telemetry.emaBps)}
          />
          <StatPill
            icon={<Cpu className="h-4 w-4 text-emerald-400" />}
            label="ICE Route"
            value={telemetry.iceRoute}
          />
          <StatPill
            icon={<Radio className="h-4 w-4 text-sky-400" />}
            label="WSS Relays"
            value={`${telemetry.relayCount}/2 Online`}
          />
          <StatPill
            icon={
              telemetry.encrypted ? (
                <Lock className="h-4 w-4 text-emerald-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-cyan-400" />
              )
            }
            label={telemetry.encrypted ? "AES-256-GCM" : "DTLS 1.3 Key"}
            value={telemetry.fingerprint}
          />
        </section>

        {/* Orbital Quantum Beam Stage */}
        <QuantumBeamCanvas
          phase={telemetry.phase}
          emaBps={telemetry.emaBps}
          localLabel="This Device"
          remoteLabel={telemetry.remoteLabel}
          remotePeerId={telemetry.remotePeerId}
        />

        {/* Primary Two-Column Studio */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 7 cols: File Teleport + Active Queue */}
          <div className="space-y-5 lg:col-span-7">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleFiles(e.dataTransfer.files);
              }}
              className={`group relative overflow-hidden rounded-2xl border-2 border-dashed p-7 text-center transition-all ${
                dragActive
                  ? "border-cyan-400 bg-cyan-500/10 shadow-[0_0_40px_rgba(0,240,255,0.2)]"
                  : "border-slate-700/80 bg-[#080D1A]/85 hover:border-cyan-500/45"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleFiles(e.target.files)}
              />
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-300 transition group-hover:scale-105">
                <UploadCloud className="h-7 w-7" />
              </div>
              <h2 className="text-lg font-semibold text-white">
                {isLinked
                  ? "Drop any file to teleport at wire speed"
                  : "Connect a peer to start beaming files"}
              </h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
                64 KB adaptive WebRTC DataChannel framing with backpressure control and SHA-256
                integrity proof. Zero cloud uploads.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={!isLinked}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-violet-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-[0_0_24px_rgba(0,240,255,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  Select Files to Beam
                </button>
                <button
                  type="button"
                  disabled={!isLinked}
                  onClick={() => void handleSampleBeam()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/90 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  Beam Sample Benchmark
                </button>
              </div>
            </div>

            {/* Transfer Stream Queue */}
            <div className="rounded-2xl border border-slate-800/80 bg-[#080D1A]/90 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Active &amp; Completed Beams ({transfers.length})
                </h3>
                <span className="font-mono text-[11px] text-slate-400">
                  TX {formatBytes(telemetry.bytesSent)} · RX {formatBytes(telemetry.bytesReceived)}
                </span>
              </div>

              {transfers.length === 0 ? (
                <div className="rounded-xl border border-slate-800/70 bg-slate-950/60 px-4 py-8 text-center text-xs text-slate-500">
                  No transfers yet. Open a{" "}
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-cyan-400 underline"
                  >
                    Twin Tab
                  </a>{" "}
                  or scan the QR code from your phone to beam files instantaneously.
                </div>
              ) : (
                <div className="space-y-3">
                  {transfers.map((item) => {
                    const pct = Math.min(
                      100,
                      Math.round((item.completedChunks / Math.max(1, item.totalChunks)) * 100),
                    );
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                item.direction === "send"
                                  ? "bg-cyan-500/15 text-cyan-300"
                                  : "bg-emerald-500/15 text-emerald-300"
                              }`}
                            >
                              {item.direction === "send" ? "TX" : "RX"}
                            </span>
                            <div>
                              <p className="text-sm font-semibold text-white">{item.name}</p>
                              <p className="font-mono text-[11px] text-slate-400">
                                {formatBytes(item.size)} · {item.completedChunks}/{item.totalChunks}{" "}
                                chunks · {formatMbps(item.bps)} · ETA {formatDuration(item.etaSec)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {item.verified && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                SHA-256 VERIFIED
                              </span>
                            )}
                            {item.objectUrl && (
                              <a
                                href={item.objectUrl}
                                download={item.name}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Save
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full transition-all duration-150 ${
                              item.status === "error"
                                ? "bg-rose-500"
                                : item.verified
                                  ? "bg-emerald-400"
                                  : "bg-gradient-to-r from-cyan-400 to-violet-400"
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>

                        {item.sha256 && (
                          <p className="mt-1.5 truncate font-mono text-[10px] text-slate-500">
                            SHA-256: {item.sha256}
                          </p>
                        )}

                        {item.previewText && (
                          <pre className="mt-2 max-h-28 overflow-auto rounded-lg border border-slate-800 bg-[#050811] p-2 font-mono text-[11px] text-slate-300">
                            {item.previewText}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Synced Code & Clipboard Studio */}
            <div className="rounded-2xl border border-slate-800/80 bg-[#080D1A]/90 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-violet-400" />
                  <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Real-Time Synced Code &amp; Clipboard
                  </h3>
                  {telemetry.remoteTyping && (
                    <span className="animate-pulse rounded-full bg-violet-500/20 px-2 py-0.5 font-mono text-[10px] text-violet-300">
                      Peer typing...
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={clipLang}
                    onChange={(e) => {
                      setClipLang(e.target.value);
                      void engineRef.current?.syncClipboard(clipboardText, e.target.value);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 outline-none"
                  >
                    <option value="typescript">TypeScript</option>
                    <option value="python">Python</option>
                    <option value="json">JSON</option>
                    <option value="markdown">Markdown</option>
                    <option value="plain">Plain Text</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => copyText("clip", clipboardText)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-400/50"
                  >
                    {copiedKey === "clip" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5 text-cyan-400" />
                    )}
                    {copiedKey === "clip" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              <textarea
                value={clipboardText}
                onChange={(e) => handleClipboardEdit(e.target.value)}
                rows={7}
                spellCheck={false}
                placeholder="Paste code, env snippets, or links here — syncs instantaneously to connected peer..."
                className="w-full rounded-xl border border-slate-800 bg-[#050811] p-3 font-mono text-xs leading-relaxed text-cyan-100 outline-none focus:border-cyan-500/60"
              />
            </div>
          </div>

          {/* Right 5 cols: QR Pairing, E2EE Lock, Throughput Scope & Logs */}
          <div className="space-y-5 lg:col-span-5">
            {/* QR + Room Link Card */}
            <div className="rounded-2xl border border-slate-800/80 bg-[#080D1A]/90 p-4">
              <div className="flex flex-col items-center gap-4 sm:flex-row">
                <QrCodeBox value={shareUrl} />
                <div className="flex-1 space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
                    INSTANT MOBILE PAIRING
                  </span>
                  <h3 className="text-base font-semibold text-white">Room {roomId}</h3>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Scan with your phone camera or share the link. Both peers connect directly
                    via WebRTC STUN/ICE without storing files on any server.
                  </p>
                  <button
                    type="button"
                    onClick={() => copyText("url", shareUrl)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200"
                  >
                    {copiedKey === "url" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5 text-cyan-400" />
                    )}
                    {copiedKey === "url" ? "Room URL Copied!" : "Copy Invite URL"}
                  </button>
                </div>
              </div>
            </div>

            {/* Optional AES-256-GCM E2EE Passphrase */}
            <div className="rounded-2xl border border-slate-800/80 bg-[#080D1A]/90 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {passphrase.trim() ? (
                    <Lock className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Unlock className="h-4 w-4 text-slate-400" />
                  )}
                  <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Zero-Knowledge E2EE Vault Key
                  </h3>
                </div>
                <span className="font-mono text-[11px] text-emerald-300">
                  {telemetry.fingerprint}
                </span>
              </div>
              <p className="mb-2.5 text-xs text-slate-400">
                Optional shared passphrase derives an extra PBKDF2 + AES-256-GCM layer on top of
                WebRTC DTLS. Both peers must enter the exact same passphrase.
              </p>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <KeyRound className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                  <input
                    type={showPass ? "text" : "password"}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Optional AES-256 passphrase..."
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-2 pl-9 pr-3 font-mono text-xs text-white outline-none focus:border-emerald-400/60"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:text-white"
                >
                  {showPass ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {/* Live Oscilloscope */}
            <ThroughputScope
              instantBps={telemetry.instantBps}
              emaBps={telemetry.emaBps}
            />

            {/* Live Protocol Event Log */}
            <div className="rounded-2xl border border-slate-800/80 bg-[#080D1A]/90 p-4">
              <div className="mb-2 flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-cyan-400" />
                <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Wire Telemetry Log
                </h3>
              </div>
              <div className="max-h-40 space-y-1 overflow-auto rounded-xl border border-slate-800/80 bg-[#050811] p-2.5 font-mono text-[11px] text-slate-400">
                {logs.map((entry, idx) => (
                  <div key={idx} className="leading-snug">
                    {entry}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Manual Offline SDP Modal */}
      {showSdpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-[#080D1A] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Airgapped / Serverless Manual SDP Handshake
              </h3>
              <button
                type="button"
                onClick={() => setShowSdpModal(false)}
                className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                Close
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-400">
              Use this when corporate firewalls block public WebSocket signaling relays. Exchange
              Offer/Answer tokens over any chat or QR.
            </p>

            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setSdpStatus("Gathering ICE candidates...");
                    const token = await engineRef.current?.createManualOffer();
                    setSdpLocal(token ?? "");
                    setSdpStatus("Offer generated — send this token to your peer.");
                  }}
                  className="rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30"
                >
                  1. Generate Offer Token
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      setSdpStatus("Processing remote offer...");
                      const ans = await engineRef.current?.acceptManualOffer(sdpRemote);
                      setSdpLocal(ans ?? "");
                      setSdpStatus("Answer generated — send back to initiator.");
                    } catch (e) {
                      setSdpStatus(e instanceof Error ? e.message : "Invalid offer token");
                    }
                  }}
                  className="rounded-lg bg-violet-500/20 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/30"
                >
                  2. Accept Offer → Create Answer
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await engineRef.current?.acceptManualAnswer(sdpRemote);
                      setSdpStatus("Answer applied — DataChannel opening!");
                    } catch (e) {
                      setSdpStatus(e instanceof Error ? e.message : "Invalid answer token");
                    }
                  }}
                  className="rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30"
                >
                  3. Apply Peer Answer
                </button>
              </div>

              {sdpStatus && (
                <p className="font-mono text-xs text-amber-300">{sdpStatus}</p>
              )}

              <div>
                <label className="mb-1 block font-mono text-[11px] text-slate-400">
                  Your Generated Token (Copy to Peer)
                </label>
                <textarea
                  readOnly
                  value={sdpLocal}
                  rows={3}
                  onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-cyan-200 outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-slate-400">
                  Paste Remote Peer Offer / Answer Token
                </label>
                <textarea
                  value={sdpRemote}
                  onChange={(e) => setSdpRemote(e.target.value)}
                  rows={3}
                  placeholder="Paste base64 SDP token here..."
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-200 outline-none focus:border-violet-400/50"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatPill({
  icon,
  label,
  value,
  accent = "text-white",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800/80 bg-[#080D1A]/90 px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="flex items-center gap-2 text-[11px] text-slate-400">
        {icon}
        <span className="font-mono uppercase tracking-wider">{label}</span>
      </div>
      <div className={`mt-1 truncate font-mono text-sm font-bold ${accent}`}>{value}</div>
    </div>
  );
}
