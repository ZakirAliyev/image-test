"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { SourceInfo } from "@/lib/image/storage";
import { VARIANT_WIDTHS } from "@/lib/image/shared";
import { formatBytes, formatMs, formatReduction } from "@/lib/format";
import { Button, Card, Field, inputCls, Segmented, Tag } from "./ui";

type Fmt = "avif" | "webp" | "jpeg" | "png";

interface Measured {
  bytes: number;
  width: number;
  height: number;
  ms: number;
}

const subscribe = () => () => {};

/** Every ready-to-use URL for one image (width × format), each optionally measured for real. */
export function VersionsPanel({ source }: { source: SourceInfo }) {
  const origin = useSyncExternalStore(subscribe, () => location.origin, () => "");
  const [quality, setQuality] = useState<string>("");
  const [compress, setCompress] = useState(false);
  const [formats, setFormats] = useState<"web" | "all">("web");
  const [measured, setMeasured] = useState<Record<string, Measured | string>>({});
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const widths = useMemo(() => {
    const ws: number[] = VARIANT_WIDTHS.filter((w) => w < source.width);
    return [...ws, source.width];
  }, [source.width]);
  const fmts: Fmt[] = formats === "all" || source.hasAlpha ? ["avif", "webp", "jpeg", "png"] : ["avif", "webp", "jpeg"];

  const buildUrl = (w: number | null, f: Fmt) => {
    const p = new URLSearchParams();
    if (w) p.set("w", String(w));
    p.set("format", f);
    if (quality) p.set("q", quality);
    if (compress) p.set("auto", "compress");
    return `/images/${source.name}?${p}`;
  };
  const rows = widths.flatMap((w) => fmts.map((f) => ({ w, f, url: buildUrl(w === source.width ? null : w, f) })));

  // Measurements belong to one URL set; clear them when the image or the parameters change.
  const key = `${source.name}|${quality}|${compress}|${formats}`;
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setMeasured({});
  }
  useEffect(() => () => abortRef.current?.abort(), [key]);

  async function measureAll() {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setMeasured({});
    for (const r of rows) {
      if (ctrl.signal.aborted) break;
      try {
        const t0 = performance.now();
        const res = await fetch(r.url, { signal: ctrl.signal });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
        const blob = await res.blob();
        const m: Measured = {
          bytes: blob.size,
          width: Number(res.headers.get("x-image-width")),
          height: Number(res.headers.get("x-image-height")),
          ms: Number(res.headers.get("x-process-ms")) || performance.now() - t0,
        };
        setMeasured((s) => ({ ...s, [r.url]: m }));
      } catch (e) {
        if (ctrl.signal.aborted) break;
        setMeasured((s) => ({ ...s, [r.url]: e instanceof Error ? e.message : String(e) }));
      }
    }
    if (!ctrl.signal.aborted) setRunning(false);
  }

  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(text);
    setTimeout(() => setCopied((c) => (c === text ? null : c)), 1200);
  }

  const originalUrl = `${origin}/images/${source.name}`;

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-4 p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-xs font-medium">Original URL</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface-2 px-2 py-1.5 font-mono text-xs">{originalUrl}</code>
            <Button onClick={() => copy(originalUrl)}>{copied === originalUrl ? "Copied" : "Copy"}</Button>
          </div>
          <p className="text-[11px] text-muted">
            {source.isUpload ? (
              <>
                Stored in <span className="font-mono">uploads/{source.name}</span>.
              </>
            ) : (
              <>
                Sample in <span className="font-mono">samples/{source.name}</span>.
              </>
            )}{" "}
            Add <span className="font-mono">?w=&amp;h=&amp;q=&amp;format=&amp;fit=</span> to get any version on the fly.
          </p>
        </div>
        <Field label="Quality" hint={quality ? `q=${quality}` : "format default"}>
          <input
            type="number"
            min={1}
            max={100}
            placeholder="default"
            value={quality}
            onChange={(e) => {
              const v = e.target.value;
              setQuality(v === "" ? "" : String(Math.max(1, Math.min(100, Math.round(Number(v)) || 1))));
            }}
            className={`${inputCls} w-28`}
          />
        </Field>
        <div className="w-44">
          <Segmented
            value={formats}
            onChange={setFormats}
            options={[
              { value: "web", label: "AVIF/WebP/JPEG" },
              { value: "all", label: "+ PNG" },
            ]}
          />
        </div>
        <label className="flex items-center gap-2 pb-2 text-xs">
          <input type="checkbox" checked={compress} onChange={(e) => setCompress(e.target.checked)} className="accent-[var(--accent)]" />
          auto=compress
        </label>
        <Button variant="primary" onClick={measureAll} disabled={running}>
          {running ? `Measuring ${Object.keys(measured).length}/${rows.length}…` : "Measure all versions"}
        </Button>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <h3 className="text-sm font-semibold">
            {rows.length} versions of {source.name}
          </h3>
          <span className="flex items-center gap-2 text-[11px] text-muted">
            <Tag kind="measured" /> size / dimensions appear after measuring (real responses)
          </span>
        </div>
        <div className="max-h-[520px] overflow-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="sticky top-0 bg-surface-2 text-[11px] text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Width</th>
                <th className="px-2 py-2 font-medium">Format</th>
                <th className="px-2 py-2 font-medium">URL</th>
                <th className="px-2 py-2 font-medium">Dimensions</th>
                <th className="px-2 py-2 text-right font-medium">Size</th>
                <th className="px-2 py-2 text-right font-medium">vs original</th>
                <th className="px-2 py-2 text-right font-medium">Encode</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => {
                const m = measured[r.url];
                const abs = origin + r.url;
                return (
                  <tr key={r.url}>
                    <td className="px-4 py-1.5 font-mono tabular-nums">
                      {r.w}px{r.w === source.width && <span className="ml-1 text-muted">(full)</span>}
                    </td>
                    <td className="px-2 py-1.5 font-mono uppercase">{r.f}</td>
                    <td className="max-w-[340px] px-2 py-1.5">
                      <code className="block truncate font-mono text-[11px] text-muted" title={abs}>
                        {r.url}
                      </code>
                    </td>
                    {typeof m === "string" ? (
                      <td colSpan={4} className="px-2 py-1.5 text-bad">
                        {m}
                      </td>
                    ) : (
                      <>
                        <td className="px-2 py-1.5 font-mono tabular-nums">{m ? `${m.width}×${m.height}` : "—"}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{m ? formatBytes(m.bytes) : "—"}</td>
                        <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${m && m.bytes <= source.bytes ? "text-good" : m ? "text-bad" : ""}`}>
                          {m ? formatReduction(source.bytes, m.bytes) : "—"}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{m ? formatMs(m.ms) : "—"}</td>
                      </>
                    )}
                    <td className="whitespace-nowrap px-4 py-1.5 text-right">
                      <button type="button" onClick={() => copy(abs)} className="mr-3 text-accent hover:underline">
                        {copied === abs ? "Copied" : "Copy"}
                      </button>
                      <a href={r.url} target="_blank" rel="noreferrer" className="mr-3 text-accent hover:underline">
                        Open
                      </a>
                      <a href={r.url} download={`${source.name.replace(/\.[^.]+$/, "")}-${r.w}.${r.f === "jpeg" ? "jpg" : r.f}`} className="text-accent hover:underline">
                        Download
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
