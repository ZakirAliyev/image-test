"use client";

import { useEffect, useRef, useState } from "react";
import type { SourceInfo } from "@/lib/image/storage";
import { formatBytes } from "@/lib/format";
import { Button, Card, Segmented, Tag } from "./ui";

export interface FrameReport {
  type: "frame-report";
  id: string;
  currentSrc: string;
  naturalWidth: number;
  naturalHeight: number;
  renderedWidth: number;
  viewport: number;
  dpr: number;
  transferSize: number | null;
  encodedBodySize: number | null;
  contentType: string | null;
  srcset: string;
  sizes: string;
  sources: { type: string; srcset: string }[];
}

const VIEWPORTS = [
  { id: "mobile", label: "Mobile", width: 375, height: 560 },
  { id: "tablet", label: "Tablet", width: 768, height: 640 },
  { id: "desktop", label: "Desktop", width: 1440, height: 760 },
] as const;

type Mode = "next" | "picture";

export function ResponsiveDemo({ source, variantsVersion }: { source: SourceInfo; variantsVersion: number }) {
  const [mode, setMode] = useState<Mode>("next");
  const [reloadKey, setReloadKey] = useState(0);
  const [reports, setReports] = useState<Record<string, FrameReport>>({});

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== location.origin) return;
      const d = e.data as FrameReport;
      if (d?.type !== "frame-report") return;
      setReports((r) => ({ ...r, [d.id]: d }));
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const frameKey = `${source.name}-${mode}-${reloadKey}-${variantsVersion}`;
  const [prevKey, setPrevKey] = useState(frameKey);
  if (prevKey !== frameKey) {
    setPrevKey(frameKey);
    setReports({});
  }

  const anyReport = Object.values(reports)[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-80">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "next", label: "next/image (B)" },
              { value: "picture", label: "<picture> + Sharp (C)" },
            ]}
          />
        </div>
        <Button onClick={() => setReloadKey((k) => k + 1)}>Reload frames</Button>
        <p className="text-xs text-muted">
          Each frame is a real page at that CSS viewport width; the browser picks the candidate. Your device pixel ratio
          {anyReport ? ` (${anyReport.dpr}x)` : ""} applies inside the frames too.
        </p>
      </div>

      {anyReport && (
        <Card className="space-y-1 p-3 font-mono text-[11px]">
          <div className="break-all">
            <span className="text-muted">sizes=</span>&quot;{anyReport.sizes}&quot;
          </div>
          {(anyReport.sources.length ? anyReport.sources : [{ type: "img", srcset: anyReport.srcset }]).map((s) => (
            <div key={s.type} className="break-all">
              <span className="text-muted">{s.type === "img" ? "srcset" : `<source type="${s.type}"> srcset`}=</span>&quot;
              {s.srcset.split(", ").map((c) => c.replace(/^.*?(?:url=[^&]*&)?(w=\d+|\d+w)/, "…$1")).join(", ")}&quot;
            </div>
          ))}
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
        {VIEWPORTS.map((v) => (
          <div key={v.id} className={v.id === "desktop" ? "lg:col-span-2" : ""}>
            <ViewportFrame
              key={frameKey}
              viewport={v}
              src={`/frame?src=${encodeURIComponent(source.name)}&mode=${mode}&id=${v.id}&v=${variantsVersion}`}
              report={reports[v.id]}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function ViewportFrame({
  viewport,
  src,
  report,
}: {
  viewport: (typeof VIEWPORTS)[number];
  src: string;
  report?: FrameReport;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1, entry.contentRect.width / viewport.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewport.width]);

  const selected = report ? describeSelection(report.currentSrc) : null;
  const bytes = report?.encodedBodySize || report?.transferSize || null;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-xs font-medium">
          {viewport.label} <span className="font-mono text-muted">{viewport.width}px</span>
        </span>
        {report ? (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
            <Tag kind="measured" />
            <span title={report.currentSrc}>
              selected <b>{selected}</b>
            </span>
            <span>
              decoded {report.naturalWidth}×{report.naturalHeight}
            </span>
            <span>rendered {report.renderedWidth}px</span>
            <span>{report.contentType?.replace("image/", "").toUpperCase() ?? ""}</span>
            <span>{bytes ? formatBytes(bytes) : "size n/a (cached / not exposed)"}</span>
          </span>
        ) : (
          <span className="font-mono text-[11px] text-muted">loading…</span>
        )}
      </div>
      <div ref={boxRef} className="w-full" style={{ maxWidth: viewport.width, height: viewport.height * scale }}>
        <iframe
          src={src}
          title={`${viewport.label} viewport`}
          loading="lazy"
          width={viewport.width}
          height={viewport.height}
          style={{ transform: `scale(${scale})`, transformOrigin: "0 0", border: 0, display: "block" }}
        />
      </div>
    </Card>
  );
}

function describeSelection(currentSrc: string): string {
  try {
    const u = new URL(currentSrc);
    if (u.pathname === "/_next/image") return `/_next/image w=${u.searchParams.get("w")} q=${u.searchParams.get("q")}`;
    return u.pathname.split("/").pop() ?? currentSrc;
  } catch {
    return currentSrc;
  }
}
