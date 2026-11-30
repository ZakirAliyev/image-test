import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import sharp, { type Sharp } from "sharp";
import {
  BENCHMARK_FORMATS,
  EXT,
  NEXT_QUALITIES,
  VARIANT_WIDTHS,
  VARIANTS_DIR,
  type OutputFormat,
} from "./config";
import { describe, ImageError, readSource, stem } from "./storage";
import { encode, openImage } from "./transform";

export type Strategy = "original" | "sharp-full" | "next" | "sharp-variant";

export interface BenchRow {
  id: string;
  strategy: Strategy;
  label: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  /** Wall-clock ms for producing this file; null for the original. */
  ms: number | null;
  /** PSNR (dB, RGB) against a lossless resize of the original. null = not applicable. */
  psnr: number | null;
  quality: number | null;
  url: string;
  note?: string;
}

export interface BenchOptions {
  quality: Record<(typeof BENCHMARK_FORMATS)[number], number>;
  compress: boolean;
  refWidth: number;
  origin: string;
}

export interface VariantManifest {
  name: string;
  version: number;
  srcWidth: number;
  srcHeight: number;
  variants: { format: OutputFormat; width: number; height: number; bytes: number; url: string }[];
}

export type BenchEvent =
  | { type: "row"; row: BenchRow }
  | { type: "skip"; message: string }
  | { type: "done"; manifest: VariantManifest; totalMs: number }
  | { type: "error"; message: string };

const running = new Set<string>();

interface Raw {
  data: Buffer;
  width: number;
  height: number;
}

async function toRgb(img: Sharp): Promise<Raw> {
  const { data, info } = await img
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function psnr(ref: Raw, test: Raw): number | null {
  if (ref.width !== test.width || ref.height !== test.height) return null;
  let se = 0;
  for (let i = 0; i < ref.data.length; i++) {
    const d = ref.data[i] - test.data[i];
    se += d * d;
  }
  const mse = se / ref.data.length;
  return mse === 0 ? 100 : Math.round(10 * Math.log10((255 * 255) / mse) * 100) / 100;
}

export function nearestNextQuality(q: number): number {
  return NEXT_QUALITIES.reduce((best, v) => (Math.abs(v - q) < Math.abs(best - q) ? v : best));
}

export async function readManifest(name: string): Promise<VariantManifest | null> {
  try {
    const raw = await fs.readFile(path.join(VARIANTS_DIR, stem(name), "manifest.json"), "utf8");
    return JSON.parse(raw) as VariantManifest;
  } catch {
    return null;
  }
}

/**
 * Generates and measures every strategy for one source image. Work runs sequentially so
 * timings are not distorted by contention. Every number comes from a real file or a real request.
 */
export async function* runBenchmark(name: string, opts: BenchOptions): AsyncGenerator<BenchEvent> {
  if (running.has(name)) throw new ImageError("A benchmark for this image is already running", 409);
  running.add(name);
  const tStart = performance.now();
  try {
    const input = await readSource(name);
    const info = await describe(name, input);
    const version = Date.now();
    const dir = path.join(VARIANTS_DIR, stem(name));
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
    const fileUrl = (file: string) => `/variants/${stem(name)}/${file}?v=${version}`;
    const write = (file: string, data: Buffer) => fs.writeFile(path.join(dir, file), data);

    // A. Original (baseline)
    yield {
      type: "row",
      row: {
        id: "original",
        strategy: "original",
        label: "Original",
        format: info.format,
        width: info.width,
        height: info.height,
        bytes: info.bytes,
        ms: null,
        psnr: null,
        quality: null,
        url: `/images/${name}`,
      },
    };

    const refCache = new Map<number, Raw>();
    const reference = async (width: number) => {
      let ref = refCache.get(width);
      if (!ref) {
        const img = openImage(input);
        ref = await toRgb(width >= info.width ? img : img.resize(width));
        refCache.set(width, ref);
      }
      return ref;
    };

    // C1. Sharp re-encode at full resolution: isolates the effect of the codec alone.
    const fullRef = await reference(info.width);
    for (const fmt of BENCHMARK_FORMATS) {
      const q = opts.quality[fmt];
      const t0 = performance.now();
      const { data, info: out } = await encode(openImage(input), fmt, q, opts.compress).toBuffer({ resolveWithObject: true });
      const ms = performance.now() - t0;
      const file = `full-${fmt}.${EXT[fmt]}`;
      await write(file, data);
      yield {
        type: "row",
        row: {
          id: `full-${fmt}`,
          strategy: "sharp-full",
          label: `Sharp · ${fmt.toUpperCase()} full size`,
          format: fmt,
          width: out.width,
          height: out.height,
          bytes: data.byteLength,
          ms,
          psnr: psnr(fullRef, await toRgb(sharp(data))),
          quality: q,
          url: fileUrl(file),
        },
      };
    }

    // B. Next.js built-in optimizer: real requests to /_next/image with different Accept headers.
    const nextQ = nearestNextQuality(opts.quality.webp);
    const nextRef = await reference(Math.min(opts.refWidth, info.width));
    const accepts: [string, string][] = [
      ["avif", "image/avif,image/webp,image/*,*/*;q=0.8"],
      ["webp", "image/webp,image/*,*/*;q=0.8"],
      ["fallback", "image/*,*/*;q=0.8"],
    ];
    for (const [key, accept] of accepts) {
      const url = `${opts.origin}/_next/image?url=${encodeURIComponent(`/images/${name}`)}&w=${opts.refWidth}&q=${nextQ}`;
      const t0 = performance.now();
      const res = await fetch(url, { headers: { Accept: accept }, cache: "no-store" });
      const data = Buffer.from(await res.arrayBuffer());
      const ms = performance.now() - t0;
      if (!res.ok) {
        yield { type: "skip", message: `Next.js (${key}) returned HTTP ${res.status}: ${data.toString("utf8").slice(0, 160)}` };
        continue;
      }
      const meta = await sharp(data).metadata();
      const fmt = meta.format === "heif" ? "avif" : (meta.format ?? "unknown");
      const ext = fmt === "jpeg" ? "jpg" : fmt;
      const file = `next-${key}.${ext}`;
      await write(file, data);
      // x-nextjs-cache on `next start`, x-vercel-cache when Vercel's image optimizer served it.
      const cache = res.headers.get("x-nextjs-cache") ?? res.headers.get("x-vercel-cache") ?? "n/a";
      yield {
        type: "row",
        row: {
          id: `next-${key}`,
          strategy: "next",
          label: key === "fallback" ? "Next.js Image · no AVIF/WebP" : `Next.js Image · ${key.toUpperCase()} browser`,
          format: fmt,
          width: meta.width,
          height: meta.height,
          bytes: data.byteLength,
          ms,
          psnr: psnr(nextRef, await toRgb(sharp(data))),
          quality: nextQ,
          url: fileUrl(file),
          note: `HTTP round-trip, cache ${cache}${cache === "HIT" ? " (cached; not encode time)" : ""}`,
        },
      };
    }

    // C2. Sharp responsive variants: widths × formats. Widths larger than the source are skipped.
    const manifest: VariantManifest = { name, version, srcWidth: info.width, srcHeight: info.height, variants: [] };
    const widths = VARIANT_WIDTHS.filter((w) => w <= info.width);
    const skipped = VARIANT_WIDTHS.filter((w) => w > info.width);
    if (skipped.length) {
      yield { type: "skip", message: `Skipped ${skipped.join(", ")}px — source is only ${info.width}px wide (no upscaling).` };
    }
    for (const w of widths) {
      const ref = await reference(w);
      for (const fmt of BENCHMARK_FORMATS) {
        const q = opts.quality[fmt];
        const t0 = performance.now();
        const { data, info: out } = await encode(openImage(input).resize(w), fmt, q, opts.compress).toBuffer({
          resolveWithObject: true,
        });
        const ms = performance.now() - t0;
        const file = `${fmt}-${w}.${EXT[fmt]}`;
        await write(file, data);
        const url = fileUrl(file);
        manifest.variants.push({ format: fmt, width: out.width, height: out.height, bytes: data.byteLength, url });
        yield {
          type: "row",
          row: {
            id: `${fmt}-${w}`,
            strategy: "sharp-variant",
            label: `Sharp · ${fmt.toUpperCase()} ${w}w`,
            format: fmt,
            width: out.width,
            height: out.height,
            bytes: data.byteLength,
            ms,
            psnr: psnr(ref, await toRgb(sharp(data))),
            quality: q,
            url,
          },
        };
      }
    }
    await write("manifest.json", Buffer.from(JSON.stringify(manifest, null, 2)));
    yield { type: "done", manifest, totalMs: performance.now() - tStart };
  } finally {
    running.delete(name);
  }
}
