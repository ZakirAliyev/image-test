"use client";

import { useEffect, useRef, useState } from "react";
import type { SourceInfo } from "@/lib/image/storage";
import { formatBytes } from "@/lib/format";
import { Card, Stat } from "./ui";

const ACCEPT = "image/jpeg,image/png,image/webp,image/avif";

export function SourcePanel({
  sources,
  current,
  onSelect,
  onUploaded,
  uploadLimit,
}: {
  sources: SourceInfo[];
  current: SourceInfo;
  onSelect: (s: SourceInfo) => void;
  onUploaded: (s: SourceInfo) => void;
  uploadLimit: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [localPreview, setLocalPreview] = useState<string | null>(null);

  // Revoke object URLs so local previews don't leak memory.
  useEffect(() => () => void (localPreview && URL.revokeObjectURL(localPreview)), [localPreview]);

  async function upload(file: File) {
    setError(null);
    // Client-side checks are a convenience only; the server re-validates by sniffing the bytes.
    if (file.size > uploadLimit) return setError(`File is ${formatBytes(file.size)} — the limit is ${formatBytes(uploadLimit)}.`);
    setLocalPreview(URL.createObjectURL(file));
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) throw new Error([json.error ?? `Upload failed (HTTP ${res.status})`, json.detail].filter(Boolean).join(" — "));
      onUploaded(json as SourceInfo);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setLocalPreview(null);
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files[0];
          if (f) void upload(f);
        }}
        className={`relative flex min-h-28 flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-dashed p-4 text-center transition-colors ${
          dragging ? "border-accent bg-accent/5" : "border-border"
        }`}
      >
        {localPreview && (
          // eslint-disable-next-line @next/next/no-img-element -- instant local blob preview while uploading
          <img src={localPreview} alt="" className="absolute inset-0 h-full w-full object-cover opacity-20" />
        )}
        <p className="relative text-sm">
          {busy ? "Uploading & validating…" : "Drop an image here or "}
          {!busy && (
            <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => inputRef.current?.click()}>
              browse
            </button>
          )}
        </p>
        <p className="relative text-[11px] text-muted">JPEG, PNG, WebP or AVIF · max {formatBytes(uploadLimit)} · max 50 MP · saved permanently</p>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="rounded-md border border-bad/40 bg-bad/5 px-3 py-2 text-xs text-bad">
          {error}
        </p>
      )}

      <div>
        <p className="mb-2 text-xs font-medium">Images</p>
        <div className="grid grid-cols-4 gap-2">
          {sources.map((s) => (
            <button
              key={s.name}
              type="button"
              onClick={() => onSelect(s)}
              title={s.name}
              className={`checker relative aspect-square overflow-hidden rounded-md border-2 ${
                s.name === current.name ? "border-accent" : "border-transparent hover:border-border"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- tiny thumbnail from our own transform endpoint */}
              <img
                src={`/images/${s.name}?w=128&h=128&fit=crop&auto=format`}
                alt={s.name}
                width={128}
                height={128}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
              {s.isUpload && (
                <span className="absolute left-1 top-1 rounded bg-black/60 px-1 font-mono text-[9px] text-white">upload</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Stat label="File" value={current.name} sub={current.isUpload ? "uploads/" : "samples/"} />
        <Stat label="Format" value={current.format.toUpperCase()} sub={current.hasAlpha ? "has alpha channel" : "no alpha"} />
        <Stat label="Dimensions" value={`${current.width} × ${current.height}`} sub={`${((current.width * current.height) / 1e6).toFixed(1)} MP`} />
        <Stat label="File size" value={formatBytes(current.bytes)} sub={`${current.bytes.toLocaleString()} bytes`} kind="measured" />
      </div>
    </Card>
  );
}
