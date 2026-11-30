"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SourceInfo } from "@/lib/image/storage";
import { DEFAULT_QUALITY, LIMITS } from "@/lib/image/shared";
import { estimateDownloadMs, EST_BANDWIDTH_MBPS, formatBytes, formatMs, formatReduction, reduction } from "@/lib/format";
import { Button, Card, Field, inputCls, Segmented, Stat } from "./ui";
import { acceptHeader, type FormatSupport } from "./use-format-support";

type Format = "auto" | "avif" | "webp" | "jpeg" | "png";
type Fit = "contain" | "cover" | "crop" | "fill";
type Crop = "center" | "entropy" | "attention";

const ASPECTS = [
  { value: "original", label: "Original", ratio: null },
  { value: "free", label: "Free height", ratio: null },
  { value: "1:1", label: "1:1", ratio: 1 },
  { value: "4:3", label: "4:3", ratio: 4 / 3 },
  { value: "3:2", label: "3:2", ratio: 3 / 2 },
  { value: "16:9", label: "16:9", ratio: 16 / 9 },
  { value: "21:9", label: "21:9", ratio: 21 / 9 },
  { value: "3:4", label: "3:4", ratio: 3 / 4 },
  { value: "9:16", label: "9:16", ratio: 9 / 16 },
] as const;
type Aspect = (typeof ASPECTS)[number]["value"];

interface Result {
  objectUrl: string;
  bytes: number;
  width: number;
  height: number;
  format: string;
  quality: number;
  serverMs: number;
  roundTripMs: number;
  upscalePrevented: boolean;
}

export function TransformPlayground({ source, support }: { source: SourceInfo; support: FormatSupport }) {
  const [format, setFormat] = useState<Format>("auto");
  const [quality, setQuality] = useState(75);
  const [width, setWidth] = useState(Math.min(1280, source.width));
  const [aspect, setAspect] = useState<Aspect>("original");
  const [freeHeight, setFreeHeight] = useState(Math.min(720, source.height));
  const [fit, setFit] = useState<Fit>("crop");
  const [crop, setCrop] = useState<Crop>("center");
  const [compress, setCompress] = useState(true);
  const [zoom, setZoom] = useState<"fit" | "actual">("fit");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  // Reset geometry when a different source is selected.
  const [prevName, setPrevName] = useState(source.name);
  if (prevName !== source.name) {
    setPrevName(source.name);
    setWidth(Math.min(1280, source.width));
    setFreeHeight(Math.min(720, source.height));
  }

  const ratio = ASPECTS.find((a) => a.value === aspect)!.ratio;
  const height = aspect === "original" ? null : aspect === "free" ? freeHeight : Math.max(1, Math.round(width / ratio!));

  const url = useMemo(() => {
    const p = new URLSearchParams();
    const auto = [format === "auto" && "format", compress && "compress"].filter(Boolean).join(",");
    if (auto) p.set("auto", auto);
    p.set("w", String(width));
    if (height != null) {
      p.set("h", String(height));
      p.set("fit", fit);
      if (fit === "crop" && crop !== "center") p.set("crop", crop);
    }
    p.set("q", String(quality));
    if (format !== "auto") p.set("format", format);
    return `/images/${source.name}?${p.toString().replace(/%2C/g, ",")}`;
  }, [source.name, format, compress, width, height, fit, crop, quality]);

  // Debounced fetch of the transformed image. Aborts stale requests and revokes old object URLs.
  useEffect(() => {
    if (format === "auto" && !support.ready) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      const t0 = performance.now();
      try {
        const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: acceptHeader(support) } });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
        const blob = await res.blob();
        const roundTripMs = performance.now() - t0;
        const h = res.headers;
        const objectUrl = URL.createObjectURL(blob);
        setResult((prev) => {
          if (prev) URL.revokeObjectURL(prev.objectUrl);
          return {
            objectUrl,
            bytes: blob.size,
            width: Number(h.get("x-image-width")),
            height: Number(h.get("x-image-height")),
            format: h.get("x-image-format") ?? blob.type,
            quality: Number(h.get("x-image-quality")),
            serverMs: Number(h.get("x-process-ms")),
            roundTripMs,
            upscalePrevented: h.get("x-upscale-prevented") === "1",
          };
        });
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [url, support, format]);

  // Revoke the last object URL on unmount.
  const resultRef = useRef(result);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);
  useEffect(() => () => void (resultRef.current && URL.revokeObjectURL(resultRef.current.objectUrl)), []);

  const red = result ? reduction(source.bytes, result.bytes) : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <Card className="space-y-4 p-4">
        <Field label="Output format" hint={format === "auto" ? `auto=format → ${support.avif ? "AVIF" : support.webp ? "WebP" : "original"}` : undefined}>
          <Segmented
            value={format}
            onChange={setFormat}
            options={[
              { value: "auto", label: "Auto" },
              { value: "avif", label: "AVIF" },
              { value: "webp", label: "WebP" },
              { value: "jpeg", label: "JPEG" },
              { value: "png", label: "PNG" },
            ]}
          />
        </Field>
        <Field label="Quality" hint={`q=${quality}`}>
          <input type="range" min={1} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="w-full" />
          <div className="flex gap-1">
            {[40, 50, 60, 75, 85].map((v) => (
              <button key={v} type="button" onClick={() => setQuality(v)} className="flex-1 rounded border border-border py-0.5 font-mono text-[10px] text-muted hover:text-fg">
                {v}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted">
            Server defaults when q is omitted: AVIF {DEFAULT_QUALITY.avif}, WebP {DEFAULT_QUALITY.webp}, JPEG {DEFAULT_QUALITY.jpeg}.
          </p>
        </Field>
        <Field label="Width" hint={`${width}px`}>
          <input
            type="range"
            min={16}
            max={Math.min(source.width, LIMITS.maxOutputDimension)}
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
            className="w-full"
          />
          <input
            type="number"
            min={1}
            max={LIMITS.maxOutputDimension}
            value={width}
            onChange={(e) => setWidth(Math.max(1, Math.min(LIMITS.maxOutputDimension, Number(e.target.value) || 1)))}
            className={inputCls}
          />
        </Field>
        <Field label="Aspect ratio">
          <select value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)} className={inputCls}>
            {ASPECTS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Height" hint={height == null ? "auto (keeps ratio)" : `${height}px`}>
          <input
            type="number"
            min={1}
            max={LIMITS.maxOutputDimension}
            value={height ?? ""}
            placeholder="auto"
            disabled={aspect !== "free"}
            onChange={(e) => setFreeHeight(Math.max(1, Math.min(LIMITS.maxOutputDimension, Number(e.target.value) || 1)))}
            className={inputCls}
          />
        </Field>
        <Field label="Crop mode (fit)">
          <Segmented
            value={fit}
            onChange={setFit}
            disabled={height == null}
            options={[
              { value: "crop", label: "crop" },
              { value: "cover", label: "cover" },
              { value: "contain", label: "contain" },
              { value: "fill", label: "fill" },
            ]}
          />
          <p className="text-[11px] text-muted">
            {height == null
              ? "Set an aspect ratio or height to enable fit modes."
              : {
                  crop: "Exact w×h box, overflow cropped.",
                  cover: "Scaled to cover w×h, no cropping (may exceed one side).",
                  contain: "Scaled to fit inside w×h, no cropping or padding.",
                  fill: "Fit inside and pad to exactly w×h (transparent / white).",
                }[fit]}
          </p>
        </Field>
        {height != null && fit === "crop" && (
          <Field label="Crop anchor">
            <Segmented
              value={crop}
              onChange={setCrop}
              options={[
                { value: "center", label: "center" },
                { value: "entropy", label: "entropy" },
                { value: "attention", label: "attention" },
              ]}
            />
          </Field>
        )}
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" checked={compress} onChange={(e) => setCompress(e.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
          <span>
            <span className="font-medium">auto=compress</span>
            <span className="block text-muted">mozjpeg + progressive, higher WebP/AVIF effort, PNG palette. Slower encode, smaller file.</span>
          </span>
        </label>
      </Card>

      <div className="min-w-0 space-y-3">
        <Card className="flex flex-wrap items-center gap-2 p-2 pl-3">
          <code className="min-w-0 flex-1 truncate font-mono text-xs" title={url}>
            {url}
          </code>
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(location.origin + url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? "Copied" : "Copy URL"}
          </Button>
          <a href={url} target="_blank" rel="noreferrer" className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-surface-2">
            Open
          </a>
          <Segmented
            value={zoom}
            onChange={setZoom}
            options={[
              { value: "fit", label: "Fit" },
              { value: "actual", label: "100%" },
            ]}
          />
        </Card>

        <div className="grid gap-3 md:grid-cols-2">
          <Pane title="Original" subtitle={`${source.format.toUpperCase()} · ${source.width}×${source.height} · ${formatBytes(source.bytes)}`} zoom={zoom}>
            {/* eslint-disable-next-line @next/next/no-img-element -- must show the exact original bytes, unoptimized */}
            <img
              src={`/images/${source.name}`}
              alt="Original"
              width={source.width}
              height={source.height}
              loading="lazy"
              decoding="async"
              className={zoom === "fit" ? "h-full w-full object-contain" : "max-w-none"}
            />
          </Pane>
          <Pane
            title="Transformed"
            subtitle={result ? `${result.format.toUpperCase()} · ${result.width}×${result.height} · ${formatBytes(result.bytes)}` : "…"}
            zoom={zoom}
            loading={loading}
          >
            {error ? (
              <p className="m-auto max-w-xs p-4 text-center text-sm text-bad">{error}</p>
            ) : result ? (
              // eslint-disable-next-line @next/next/no-img-element -- blob of the exact measured response
              <img
                src={result.objectUrl}
                alt="Transformed"
                width={result.width}
                height={result.height}
                className={zoom === "fit" ? "h-full w-full object-contain" : "max-w-none"}
              />
            ) : null}
          </Pane>
        </div>

        {result && !error && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            <Stat label="Original size" value={formatBytes(source.bytes)} kind="measured" />
            <Stat label="Optimized size" value={formatBytes(result.bytes)} kind="measured" />
            <Stat label="Compression" value={formatReduction(source.bytes, result.bytes)} tone={red >= 0 ? "good" : "bad"} kind="measured" sub="(orig − opt) / orig" />
            <Stat label="Original dimensions" value={`${source.width}×${source.height}`} />
            <Stat
              label="Optimized dimensions"
              value={`${result.width}×${result.height}`}
              sub={result.upscalePrevented ? "upscaling prevented" : undefined}
            />
            <Stat label="Format" value={result.format.toUpperCase()} sub={format === "auto" ? "negotiated via Accept" : "explicit"} />
            <Stat label="Quality" value={`q=${result.quality}`} />
            <Stat label="Server processing" value={formatMs(result.serverMs)} kind="measured" sub="decode + resize + encode" />
            <Stat label="Round trip" value={formatMs(result.roundTripMs)} kind="measured" sub="fetch → blob, localhost" />
            <Stat
              label="Download on 4G"
              value={`${formatMs(estimateDownloadMs(result.bytes))} vs ${formatMs(estimateDownloadMs(source.bytes))}`}
              kind="estimate"
              sub={`assumes ${EST_BANDWIDTH_MBPS} Mbps, no latency`}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function Pane({
  title,
  subtitle,
  zoom,
  loading,
  children,
}: {
  title: string;
  subtitle: string;
  zoom: "fit" | "actual";
  loading?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-xs font-medium">{title}</span>
        <span className="truncate font-mono text-[11px] text-muted">{subtitle}</span>
      </div>
      <div className={`checker relative flex h-[340px] ${zoom === "actual" ? "overflow-auto" : "overflow-hidden"}`}>
        {children}
        {loading && <div className="absolute right-2 top-2 rounded bg-black/60 px-2 py-0.5 font-mono text-[10px] text-white">processing…</div>}
      </div>
    </Card>
  );
}
