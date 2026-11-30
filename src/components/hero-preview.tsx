"use client";

import Image from "next/image";
import { useState } from "react";
import type { SourceInfo } from "@/lib/image/storage";
import { formatBytes, formatReduction } from "@/lib/format";
import { Card, Tag } from "./ui";

/** Must match the rendered width of the hero column in Lab: full width on small screens, ~800px beside the source panel. */
const HERO_SIZES = "(max-width: 1023px) calc(100vw - 32px), 820px";

interface Delivered {
  url: string;
  width: number;
  bytes: number | null;
  format: string | null;
}

/**
 * Strategy B. The hero is the page's LCP candidate, so it loads eagerly with high fetch priority;
 * width/height reserve the box (no CLS) and `sizes` lets the browser pick from the deviceSizes srcset.
 */
export function HeroPreview({ source }: { source: SourceInfo }) {
  const [delivered, setDelivered] = useState<Delivered | null>(null);

  async function onLoad(e: React.SyntheticEvent<HTMLImageElement>) {
    const img = e.currentTarget;
    const url = new URL(img.currentSrc, location.href);
    const entry = performance.getEntriesByName(url.href).at(-1) as PerformanceResourceTiming | undefined;
    let format: string | null = null;
    try {
      format = (await fetch(url, { method: "HEAD", cache: "force-cache" })).headers.get("content-type");
    } catch {}
    setDelivered({
      url: url.pathname + url.search,
      width: Number(url.searchParams.get("w")) || img.naturalWidth,
      bytes: entry?.encodedBodySize || entry?.transferSize || null,
      format,
    });
  }

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div>
          <p className="text-sm font-medium">next/image hero</p>
          <p className="font-mono text-[11px] text-muted">loading=&quot;eager&quot; fetchPriority=&quot;high&quot; · formats AVIF → WebP</p>
        </div>
        {delivered && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
            <Tag kind="measured" />
            <span>w={delivered.width}</span>
            <span>{delivered.format?.replace("image/", "").toUpperCase()}</span>
            {delivered.bytes ? (
              <span>
                {formatBytes(delivered.bytes)} <span className="text-good">{formatReduction(source.bytes, delivered.bytes)}</span>
              </span>
            ) : (
              <span className="text-muted">size n/a (cached)</span>
            )}
          </div>
        )}
      </div>
      <div className="checker flex flex-1 items-center justify-center p-3">
        <Image
          key={source.name}
          src={`/images/${source.name}`}
          alt={`Hero preview of ${source.name}`}
          width={source.width}
          height={source.height}
          sizes={HERO_SIZES}
          quality={75}
          loading="eager"
          fetchPriority="high"
          onLoad={onLoad}
          className="h-auto max-h-[460px] w-auto max-w-full rounded-md object-contain"
        />
      </div>
    </Card>
  );
}
