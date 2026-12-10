import { useEffect, useRef } from "react";
import { formatMbps } from "../lib/protocol";

interface Props {
  instantBps: number;
  emaBps: number;
}

export function ThroughputScope({ instantBps, emaBps }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<{ inst: number[]; ema: number[] }>({
    inst: new Array(72).fill(0),
    ema: new Array(72).fill(0),
  });

  useEffect(() => {
    const h = historyRef.current;
    h.inst.push((instantBps * 8) / 1_000_000);
    h.ema.push((emaBps * 8) / 1_000_000);
    if (h.inst.length > 72) h.inst.shift();
    if (h.ema.length > 72) h.ema.shift();

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const ht = canvas.clientHeight;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(ht * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, w, ht);

    // Subtle horizontal grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (ht / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const maxVal = Math.max(5, ...h.inst, ...h.ema) * 1.15;
    const drawSeries = (series: number[], stroke: string, fill?: string) => {
      if (series.length < 2) return;
      ctx.beginPath();
      series.forEach((v, idx) => {
        const x = (idx / (series.length - 1)) * w;
        const y = ht - Math.max(2, (v / maxVal) * (ht - 10));
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      if (fill) {
        ctx.lineTo(w, ht);
        ctx.lineTo(0, ht);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
    };

    drawSeries(h.inst, "#00F0FF", "rgba(0, 240, 255, 0.12)");
    drawSeries(h.ema, "#A78BFA");
  }, [instantBps, emaBps]);

  return (
    <div className="rounded-xl border border-slate-800/80 bg-[#080C18]/90 p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-mono uppercase tracking-wider text-slate-400">
          Throughput Oscilloscope
        </span>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-cyan-300">LIVE {formatMbps(instantBps)}</span>
          <span className="text-violet-300">EMA {formatMbps(emaBps)}</span>
        </div>
      </div>
      <canvas ref={canvasRef} className="h-20 w-full" />
    </div>
  );
}
