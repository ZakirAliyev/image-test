"use client";

import { useEffect, useState } from "react";

export interface FormatSupport {
  avif: boolean;
  webp: boolean;
  ready: boolean;
}

function probe(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

/**
 * Detects real browser decode support by loading tiny images from our own transform endpoint.
 * Used to send an honest Accept header when fetch() requests auto=format (fetch sends Accept: *\/*).
 */
export function useFormatSupport(sample: string): FormatSupport {
  const [s, setS] = useState<FormatSupport>({ avif: false, webp: false, ready: false });
  useEffect(() => {
    let alive = true;
    Promise.all([
      probe(`/images/${sample}?w=8&format=avif`),
      probe(`/images/${sample}?w=8&format=webp`),
    ]).then(([avif, webp]) => alive && setS({ avif, webp, ready: true }));
    return () => {
      alive = false;
    };
    // Probe once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return s;
}

export function acceptHeader(s: FormatSupport): string {
  return [s.avif && "image/avif", s.webp && "image/webp", "image/*", "*/*;q=0.8"].filter(Boolean).join(",");
}
