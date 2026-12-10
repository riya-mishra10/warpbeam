import { useEffect, useRef } from "react";
import { ConnectionPhase } from "../lib/webrtc";

interface Props {
  phase: ConnectionPhase;
  emaBps: number;
  localLabel: string;
  remoteLabel: string | null;
  remotePeerId: string | null;
}

interface Particle {
  t: number;
  speed: number;
  laneOffset: number;
  size: number;
  hue: string;
}

export function QuantumBeamCanvas({
  phase,
  emaBps,
  localLabel,
  remoteLabel,
  remotePeerId,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ phase, emaBps });
  stateRef.current = { phase, emaBps };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const particles: Particle[] = Array.from({ length: 56 }, (_, i) => ({
      t: (i / 56) % 1,
      speed: 0.005 + Math.random() * 0.01,
      laneOffset: (Math.random() - 0.5) * 34,
      size: 1.5 + Math.random() * 2.3,
      hue: i % 3 === 0 ? "#10B981" : i % 2 === 0 ? "#00F0FF" : "#A78BFA",
    }));

    const dust = Array.from({ length: 42 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.6 + Math.random() * 1.4,
      vx: (Math.random() - 0.5) * 0.0002,
      vy: (Math.random() - 0.5) * 0.0002,
      a: 0.15 + Math.random() * 0.35,
    }));

    let rafId = 0;
    let tick = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = () => {
      tick += 0.025;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      ctx.clearRect(0, 0, w, h);

      // Ambient starfield dust
      for (const d of dust) {
        d.x = (d.x + d.vx + 1) % 1;
        d.y = (d.y + d.vy + 1) % 1;
        ctx.fillStyle = `rgba(148, 163, 184, ${d.a})`;
        ctx.beginPath();
        ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
        ctx.fill();
      }

      const { phase: curPhase, emaBps: curBps } = stateRef.current;
      const leftX = w * 0.16;
      const rightX = w * 0.84;
      const centerY = h * 0.5;
      const mbps = (curBps * 8) / 1_000_000;
      const boost = curPhase === "beaming" ? Math.min(4.5, 1.4 + mbps / 15) : 1;

      const beamColor =
        curPhase === "beaming"
          ? "#00F0FF"
          : curPhase === "connected"
            ? "#10B981"
            : curPhase === "handshaking"
              ? "#A78BFA"
              : "#F59E0B";

      // Draw orbital quantum bridge
      if (curPhase === "connected" || curPhase === "beaming" || curPhase === "handshaking") {
        for (let strand = -1; strand <= 1; strand++) {
          ctx.beginPath();
          const amp = strand * (curPhase === "beaming" ? 26 : 16) + Math.sin(tick * 2 + strand) * 6;
          ctx.moveTo(leftX, centerY);
          ctx.bezierCurveTo(
            w * 0.38,
            centerY - amp,
            w * 0.62,
            centerY + amp,
            rightX,
            centerY,
          );
          ctx.strokeStyle =
            strand === 0
              ? beamColor
              : curPhase === "beaming"
                ? "rgba(0, 240, 255, 0.35)"
                : "rgba(139, 92, 246, 0.25)";
          ctx.lineWidth = strand === 0 ? (curPhase === "beaming" ? 2.6 : 1.8) : 1;
          ctx.shadowBlur = curPhase === "beaming" ? 16 : 8;
          ctx.shadowColor = beamColor;
          ctx.stroke();
          ctx.shadowBlur = 0;
        }

        // Animated data packet particles along the beam
        const activeCount = curPhase === "beaming" ? particles.length : 18;
        for (let i = 0; i < activeCount; i++) {
          const p = particles[i];
          p.t = (p.t + p.speed * boost) % 1;
          const t = p.t;
          const x = leftX + (rightX - leftX) * t;
          const wave = Math.sin(t * Math.PI * 2 + tick * 2.5) * (curPhase === "beaming" ? 14 : 6);
          const y = centerY + (p.laneOffset * Math.sin(t * Math.PI)) * 0.65 + wave * 0.35;

          ctx.fillStyle = p.hue;
          ctx.shadowBlur = curPhase === "beaming" ? 12 : 6;
          ctx.shadowColor = p.hue;
          ctx.beginPath();
          ctx.arc(x, y, curPhase === "beaming" ? p.size * 1.15 : p.size * 0.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      } else {
        // Searching radar arc
        ctx.setLineDash([5, 7]);
        ctx.beginPath();
        ctx.moveTo(leftX + 34, centerY);
        ctx.lineTo(rightX - 34, centerY);
        ctx.strokeStyle = "rgba(245, 158, 11, 0.28)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);

        const pulseR = ((tick * 24) % 58) + 18;
        const alpha = Math.max(0, 1 - (pulseR - 18) / 58);
        ctx.beginPath();
        ctx.arc(leftX, centerY, pulseR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(0, 240, 255, ${alpha * 0.45})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Draw Peer Nodes
      drawNode(ctx, leftX, centerY, "#00F0FF", tick, true);
      drawNode(
        ctx,
        rightX,
        centerY,
        remotePeerId ? beamColor : "#475569",
        -tick * 0.9,
        Boolean(remotePeerId),
      );

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <div className="relative h-44 w-full overflow-hidden rounded-2xl border border-slate-800/80 bg-[#070B16]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      <canvas ref={canvasRef} className="h-full w-full" />
      <div className="pointer-events-none absolute inset-x-0 bottom-2.5 flex items-center justify-between px-6 text-xs">
        <div className="flex flex-col">
          <span className="font-mono text-[10px] uppercase tracking-widest text-cyan-400">
            Local Node
          </span>
          <span className="font-semibold text-slate-200">{localLabel}</span>
        </div>
        <div className="rounded-full border border-slate-700/80 bg-slate-950/80 px-3 py-1 font-mono text-[11px] text-slate-300 backdrop-blur">
          {phase === "beaming"
            ? "QUANTUM STREAM ACTIVE"
            : phase === "connected"
              ? "P2P DATA CHANNEL LOCKED"
              : phase === "handshaking"
                ? "ICE / DTLS HANDSHAKE"
                : "DISCOVERING PEERS..."}
        </div>
        <div className="flex flex-col text-right">
          <span className="font-mono text-[10px] uppercase tracking-widest text-violet-400">
            Remote Peer
          </span>
          <span className="font-semibold text-slate-200">
            {remoteLabel ?? (remotePeerId ? remotePeerId : "Waiting for peer")}
          </span>
        </div>
      </div>
    </div>
  );
}

function drawNode(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  angle: number,
  active: boolean,
) {
  ctx.save();
  ctx.translate(x, y);

  // Outer dashed orbital ring
  ctx.save();
  ctx.rotate(angle);
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.strokeStyle = active ? `${color}88` : "rgba(100,116,139,0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // Glow core
  const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
  grad.addColorStop(0, active ? color : "#64748B");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 22, 0, Math.PI * 2);
  ctx.fill();

  // Inner solid core
  ctx.beginPath();
  ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fillStyle = active ? "#E2E8F0" : "#475569";
  ctx.fill();

  ctx.restore();
}
