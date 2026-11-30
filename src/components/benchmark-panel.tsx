"use client";

import { useEffect, useRef, useState } from "react";
import type { BenchEvent, BenchRow } from "@/lib/image/benchmark";
import type { SourceInfo } from "@/lib/image/storage";
import { DEFAULT_QUALITY, VARIANT_WIDTHS } from "@/lib/image/shared";
import { bitsPerPixel, formatBytes, formatMs, formatReduction, reduction } from "@/lib/format";
import { Button, Card, Field, inputCls, Tag } from "./ui";
import { SizeChart } from "./size-chart";

const STRATEGY_LABEL: Record<BenchRow["strategy"], string> = {
  original: "A · Original",
  "sharp-full": "C · Sharp (full size)",
  next: "B · Next.js Image",
  "sharp-variant": "C · Sharp variant",
};

export function BenchmarkPanel({ source, onComplete }: { source: SourceInfo; onComplete: () => void }) {
  const widths = VARIANT_WIDTHS.filter((w) => w <= source.width);
  const defaultRef = widths.includes(1280) ? 1280 : (widths.at(-1) ?? 320);
  const [quality, setQuality] = useState({ jpeg: DEFAULT_QUALITY.jpeg, webp: DEFAULT_QUALITY.webp, avif: DEFAULT_QUALITY.avif });
  const [compress, setCompress] = useState(true);
  const [refWidth, setRefWidth] = useState<number>(defaultRef);
  const [rows, setRows] = useState<BenchRow[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [status, setStatus] = useState<"idle" | "running" | "done" | "error">("idle");
  const [totalMs, setTotalMs] = useState<number | null>(null);
  const [ranRef, setRanRef] = useState<number>(defaultRef);
  const abortRef = useRef<AbortController | null>(null);

  // A new source invalidates previous results.
  const [prevName, setPrevName] = useState(source.name);
  if (prevName !== source.name) {
    setPrevName(source.name);
    setRows([]);
    setNotes([]);
    setStatus("idle");
    setRefWidth(defaultRef);
  }
  useEffect(() => () => abortRef.current?.abort(), [source.name]);

  async function run() {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRows([]);
    setNotes([]);
    setTotalMs(null);
    setStatus("running");
    setRanRef(refWidth);
    try {
      const res = await fetch("/api/benchmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: source.name, quality, compress, refWidth }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const evt = JSON.parse(line) as BenchEvent;
          if (evt.type === "row") setRows((r) => [...r, evt.row]);
          else if (evt.type === "skip") setNotes((n) => [...n, evt.message]);
          else if (evt.type === "error") throw new Error(evt.message);
          else if (evt.type === "done") {
            setTotalMs(evt.totalMs);
            setStatus("done");
            onComplete();
          }
        }
      }
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setNotes((n) => [...n, e instanceof Error ? e.message : String(e)]);
      setStatus("error");
    }
  }

  const original = rows.find((r) => r.strategy === "original");
  const summary = rows.filter((r) => r.strategy !== "sharp-variant" || r.id.endsWith(`-${ranRef}`));
  const variants = rows.filter((r) => r.strategy === "sharp-variant");

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-4 p-4">
        {(["jpeg", "webp", "avif"] as const).map((f) => (
          <Field key={f} label={`${f.toUpperCase()} quality`}>
            <input
              type="number"
              min={1}
              max={100}
              value={quality[f]}
              onChange={(e) => setQuality((q) => ({ ...q, [f]: Math.max(1, Math.min(100, Number(e.target.value) || 1)) }))}
              className={`${inputCls} w-24`}
            />
          </Field>
        ))}
        <Field label="Reference width" hint="Next.js vs Sharp">
          <select value={refWidth} onChange={(e) => setRefWidth(Number(e.target.value))} className={`${inputCls} w-32`}>
            {(widths.length ? widths : [320]).map((w) => (
              <option key={w} value={w}>
                {w}px
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 pb-2 text-xs">
          <input type="checkbox" checked={compress} onChange={(e) => setCompress(e.target.checked)} className="accent-[var(--accent)]" />
          Encoder effort (compress)
        </label>
        <div className="ml-auto flex items-center gap-3">
          {status === "running" && <span className="font-mono text-xs text-muted">{rows.length} files measured…</span>}
          {status === "done" && totalMs != null && <span className="font-mono text-xs text-muted">done in {(totalMs / 1000).toFixed(1)} s</span>}
          <Button variant="primary" onClick={run} disabled={status === "running"}>
            {status === "running" ? "Running…" : rows.length ? "Re-run benchmark" : "Run benchmark"}
          </Button>
        </div>
      </Card>

      {notes.length > 0 && (
        <ul className="space-y-1 text-xs text-muted">
          {notes.map((n, i) => (
            <li key={i}>• {n}</li>
          ))}
        </ul>
      )}

      {rows.length === 0 && status === "idle" && (
        <Card className="p-8 text-center text-sm text-muted">
          Runs every strategy on <span className="font-mono">{source.isUpload ? "the uploaded image" : source.name}</span> and writes real files to{" "}
          <span className="font-mono">.lab-data/variants</span>. Nothing is shown until it has been generated and measured.
        </Card>
      )}

      {original && (
        <>
          <BenchTable title={`Strategy comparison · reference width ${ranRef}px`} rows={summary} original={original} />
          {variants.length > 0 && (
            <Card className="p-4">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">Sharp variant size by width</h3>
                <span className="flex items-center gap-2 text-[11px] text-muted">
                  <Tag kind="measured" /> bytes on disk of each generated file
                </span>
              </div>
              <SizeChart rows={variants} originalBytes={original.bytes} />
            </Card>
          )}
          {variants.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer text-sm font-medium text-muted hover:text-fg">
                All {variants.length} Sharp variants (responsive set)
              </summary>
              <div className="mt-3">
                <BenchTable title="Responsive variant matrix" rows={[original, ...variants]} original={original} />
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

function BenchTable({ title, rows, original }: { title: string; rows: BenchRow[]; original: BenchRow }) {
  const best = Math.min(...rows.filter((r) => r.strategy !== "original").map((r) => bitsPerPixel(r.bytes, r.width, r.height)));
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="flex items-center gap-2 text-[11px] text-muted">
          <Tag kind="measured" /> every value comes from a generated file or real request
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-xs">
          <thead className="bg-surface-2 text-[11px] text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Strategy</th>
              <th className="px-2 py-2 font-medium">Format</th>
              <th className="px-2 py-2 font-medium">Dimensions</th>
              <th className="px-2 py-2 text-right font-medium">File size</th>
              <th className="px-2 py-2 text-right font-medium">Reduction</th>
              <th className="px-2 py-2 text-right font-medium" title="Bits per pixel — size normalised by resolution">
                bpp
              </th>
              <th className="px-2 py-2 text-right font-medium" title="PSNR vs. a lossless resize of the original at the same dimensions. Higher is better; ≥40 dB is usually visually transparent.">
                PSNR
              </th>
              <th className="px-2 py-2 text-right font-medium">Processing</th>
              <th className="px-4 py-2 font-medium">Preview</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => {
              const bpp = bitsPerPixel(r.bytes, r.width, r.height);
              const red = reduction(original.bytes, r.bytes);
              return (
                <tr key={r.id} className={r.strategy === "original" ? "bg-surface-2/50" : ""}>
                  <td className="px-4 py-2">
                    <div className="font-medium">{r.label}</div>
                    <div className="text-[11px] text-muted">{STRATEGY_LABEL[r.strategy]}</div>
                  </td>
                  <td className="px-2 py-2 font-mono uppercase">{r.format}</td>
                  <td className="px-2 py-2 font-mono tabular-nums">
                    {r.width}×{r.height}
                  </td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums">{formatBytes(r.bytes)}</td>
                  <td className={`px-2 py-2 text-right font-mono tabular-nums ${r.strategy === "original" ? "text-muted" : red >= 0 ? "text-good" : "text-bad"}`}>
                    {r.strategy === "original" ? "baseline" : formatReduction(original.bytes, r.bytes)}
                  </td>
                  <td className={`px-2 py-2 text-right font-mono tabular-nums ${bpp === best ? "font-semibold text-good" : ""}`}>{bpp.toFixed(2)}</td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums">{r.psnr == null ? "—" : r.psnr >= 100 ? "∞" : `${r.psnr.toFixed(1)} dB`}</td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums" title={r.note}>
                    {formatMs(r.ms)}
                    {r.note && <div className="max-w-40 truncate text-[10px] text-muted">{r.note}</div>}
                  </td>
                  <td className="px-4 py-2">
                    <a href={r.url} target="_blank" rel="noreferrer" className="checker block h-10 w-16 overflow-hidden rounded border border-border" title="Open the exact file">
                      {/* Thumbnail is the exact file scaled by CSS (original: small preview, to avoid a multi-MB download). */}
                      {/* eslint-disable-next-line @next/next/no-img-element -- must show the measured file itself */}
                      <img
                        src={r.strategy === "original" ? `${r.url}?w=128&format=webp` : r.url}
                        alt={r.label} width={64} height={40} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
