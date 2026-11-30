"use client";

import { useEffect } from "react";
import type { FrameReport } from "./responsive-demo";

/** Reports the candidate the browser actually selected (currentSrc) plus its measured size to the parent. */
export function FrameReporter({ id }: { id: string }) {
  useEffect(() => {
    const img = document.getElementById("probe") as HTMLImageElement | null;
    if (!img || window.parent === window) return;
    let cancelled = false;

    async function report() {
      if (cancelled || !img) return;
      const abs = new URL(img.currentSrc, location.href).href;
      const entry = performance.getEntriesByName(abs).at(-1) as PerformanceResourceTiming | undefined;
      let contentType: string | null = null;
      try {
        // Served from the HTTP cache, so this does not download the image again.
        const res = await fetch(abs, { method: "HEAD", cache: "force-cache" });
        contentType = res.headers.get("content-type");
      } catch {}
      const msg: FrameReport = {
        type: "frame-report",
        id,
        currentSrc: abs,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        renderedWidth: Math.round(img.getBoundingClientRect().width),
        viewport: window.innerWidth,
        dpr: window.devicePixelRatio,
        transferSize: entry?.transferSize ?? null,
        encodedBodySize: entry?.encodedBodySize ?? null,
        contentType,
        srcset: img.getAttribute("srcset") ?? "",
        sizes: img.getAttribute("sizes") ?? "",
        sources: Array.from(img.parentElement?.querySelectorAll("source") ?? []).map((s) => ({
          type: s.type,
          srcset: s.srcset,
        })),
      };
      window.parent.postMessage(msg, location.origin);
    }

    if (img.complete && img.naturalWidth) void report();
    else img.addEventListener("load", () => void report(), { once: true });
    return () => {
      cancelled = true;
    };
  }, [id]);
  return null;
}
