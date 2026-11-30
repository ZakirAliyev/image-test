"use client";

import { useState } from "react";
import type { BenchRow } from "@/lib/image/benchmark";
import { formatBytes, reduction } from "@/lib/format";

const SERIES = [
  { key: "jpeg", label: "JPEG", color: "var(--s-jpeg)" },
  { key: "webp", label: "WebP", color: "var(--s-webp)" },
  { key: "avif", label: "AVIF", color: "var(--s-avif)" },
] as const;

const W = 720;
const H = 260;
const M = { top: 12, right: 56, bottom: 28, left: 56 };

function niceMax(v: number): number {
  const step = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / step) * step;
}

/** Line chart: file size (y) against output width (x), one line per format. Single y-axis. */
export function SizeChart({ rows, originalBytes }: { rows: BenchRow[]; originalBytes: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const widths = [...new Set(rows.map((r) => r.width))].sort((a, b) => a - b);
  if (widths.length === 0) return null;
  const maxBytes = niceMax(Math.max(...rows.map((r) => r.bytes)));
  const xMin = widths[0];
  const xMax = widths.at(-1)!;
  const x = (w: number) => M.left + (xMax === xMin ? 0.5 : (w - xMin) / (xMax - xMin)) * (W - M.left - M.right);
  const y = (b: number) => H - M.bottom - (b / maxBytes) * (H - M.top - M.bottom);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * maxBytes);
  const at = (fmt: string, w: number) => rows.find((r) => r.format === fmt && r.width === w);

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-xs" aria-hidden>
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="File size by width for JPEG, WebP and AVIF variants">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10} fill="var(--muted)">
              {formatBytes(t)}
            </text>
          </g>
        ))}
        {widths.map((w) => (
          <text key={w} x={x(w)} y={H - 8} textAnchor="middle" fontSize={10} fill="var(--muted)">
            {w}
          </text>
        ))}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={H - M.bottom} stroke="var(--muted)" strokeDasharray="3 3" />}
        {SERIES.map((s) => {
          const pts = widths.map((w) => at(s.key, w)).filter((r): r is BenchRow => !!r);
          if (!pts.length) return null;
          const last = pts.at(-1)!;
          return (
            <g key={s.key}>
              <polyline
                points={pts.map((r) => `${x(r.width)},${y(r.bytes)}`).join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {pts.map((r) => (
                <circle key={r.id} cx={x(r.width)} cy={y(r.bytes)} r={hover === r.width ? 4.5 : 3} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              ))}
              <text x={x(last.width) + 8} y={y(last.bytes)} dy="0.32em" fontSize={10} fill="var(--fg)">
                {s.label}
              </text>
            </g>
          );
        })}
        {/* Hit targets: one full-height column per width */}
        {widths.map((w, i) => {
          const left = i === 0 ? M.left : (x(widths[i - 1]) + x(w)) / 2;
          const right = i === widths.length - 1 ? W - M.right : (x(w) + x(widths[i + 1])) / 2;
          return (
            <rect
              key={w}
              x={left}
              y={M.top}
              width={right - left}
              height={H - M.top - M.bottom}
              fill="transparent"
              onMouseEnter={() => setHover(w)}
              onMouseLeave={() => setHover(null)}
            />
          );
        })}
      </svg>
      {hover != null && (
        <div
          className="pointer-events-none absolute top-8 z-10 rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-lg"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: x(hover) > W / 2 ? "translateX(calc(-100% - 12px))" : "translateX(12px)" }}
        >
          <div className="mb-1 font-medium">{hover}px wide</div>
          {SERIES.map((s) => {
            const r = at(s.key, hover);
            return r ? (
              <div key={s.key} className="flex items-center gap-2 font-mono tabular-nums">
                <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                <span className="w-10">{s.label}</span>
                <span className="w-16 text-right">{formatBytes(r.bytes)}</span>
                <span className="text-muted">−{reduction(originalBytes, r.bytes).toFixed(0)}%</span>
              </div>
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}
