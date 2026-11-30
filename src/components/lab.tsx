"use client";

import { useEffect, useState } from "react";
import type { SourceInfo } from "@/lib/image/storage";
import { BenchmarkPanel } from "./benchmark-panel";
import { HeroPreview } from "./hero-preview";
import { ResponsiveDemo } from "./responsive-demo";
import { SourcePanel } from "./source-panel";
import { TransformPlayground } from "./transform-playground";
import { Section, ThemeToggle } from "./ui";
import { useFormatSupport } from "./use-format-support";
import { VersionsPanel } from "./versions-panel";

const NAV = [
  ["source", "Source"],
  ["versions", "Versions"],
  ["transform", "Transform"],
  ["benchmark", "Benchmark"],
  ["responsive", "Responsive"],
] as const;

export function Lab({ samples, uploadLimit }: { samples: SourceInfo[]; uploadLimit: number }) {
  const [uploads, setUploads] = useState<SourceInfo[]>([]);
  const [current, setCurrent] = useState<SourceInfo | null>(samples[0] ?? null);
  const [variantsVersion, setVariantsVersion] = useState(0);
  const support = useFormatSupport(samples[0]?.name ?? "");

  // uploads/ changes at runtime, so it is read on the client instead of being baked into the cached page.
  useEffect(() => {
    let alive = true;
    fetch("/api/images")
      .then((r) => (r.ok ? r.json() : { uploads: [] }))
      .then((d: { uploads: SourceInfo[] }) => {
        if (!alive) return;
        setUploads((cur) => [...cur, ...d.uploads.filter((u) => !cur.some((c) => c.name === u.name))]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!current) {
    return (
      <p className="p-10 text-center text-sm text-muted">
        No sample images found. Run <code className="font-mono">npm run samples</code> or upload an image.
      </p>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-border bg-bg/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-4 px-4 py-3">
          <div className="mr-auto">
            <h1 className="text-sm font-semibold tracking-tight">Image Optimization Lab</h1>
            <p className="text-[11px] text-muted">Original · next/image · Sharp variants · URL transforms — measured locally</p>
          </div>
          <nav className="hidden gap-4 text-xs text-muted md:flex">
            {NAV.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="hover:text-fg">
                {label}
              </a>
            ))}
          </nav>
          <div className="w-44">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] space-y-12 px-4 py-6">
        <Section
          id="source"
          eyebrow="A · Original  /  B · next/image"
          title="Source image"
          description="Upload an image (saved permanently under its own file name: the uploads/ folder locally, Vercel Blob when deployed) or pick a sample. The original is the baseline for every comparison; the hero on the right is the same file delivered by next/image."
        >
          <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
            <SourcePanel
              sources={[...uploads, ...samples]}
              current={current}
              uploadLimit={uploadLimit}
              onSelect={setCurrent}
              onUploaded={(s) => {
                setUploads((u) => [s, ...u]);
                setCurrent(s);
              }}
            />
            <HeroPreview source={current} />
          </div>
        </Section>

        <Section
          id="versions"
          eyebrow="URLs"
          title="Versions"
          description="Every width × format of this image as a direct URL. Copy, open or download any of them, or measure them all to see real sizes."
        >
          <VersionsPanel source={current} />
        </Section>

        <Section
          id="transform"
          eyebrow="D · URL-based transformation"
          title="Transformation playground"
          description={
            <>
              Imgix-style URL parameters processed on demand by Sharp on this local server (<code className="font-mono">/images/[name]</code>). It
              demonstrates how image CDNs work. It is not a CDN: there is no edge cache or global distribution.
            </>
          }
        >
          <TransformPlayground source={current} support={support} />
        </Section>

        <Section
          id="benchmark"
          eyebrow="A vs B vs C"
          title="Benchmark"
          description="Generates real files with Sharp, requests the real Next.js optimizer, and measures size, dimensions, PSNR and processing time. Runs sequentially to keep timings clean."
        >
          <BenchmarkPanel source={current} onComplete={() => setVariantsVersion((v) => v + 1)} />
        </Section>

        <Section
          id="responsive"
          eyebrow="srcset + sizes"
          title="Responsive delivery"
          description="The same image at 375, 768 and 1440px viewports. Each frame reports the resource its browser actually selected (currentSrc), the decoded size and the bytes from the Resource Timing API."
        >
          <ResponsiveDemo source={current} variantsVersion={variantsVersion} />
        </Section>
      </main>

      <footer className="mx-auto max-w-[1400px] px-4 pb-10 text-[11px] text-muted">
        Values marked <span className="text-good">measured</span> come from real files or requests. Values marked estimate are derived from measured bytes
        with a stated assumption.
      </footer>
    </div>
  );
}
