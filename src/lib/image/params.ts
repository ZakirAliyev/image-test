import { LIMITS, OUTPUT_FORMATS, type OutputFormat } from "./config";
import { ImageError } from "./storage";

export const FITS = ["contain", "cover", "crop", "fill"] as const;
export type Fit = (typeof FITS)[number];
export const CROP_POSITIONS = ["center", "entropy", "attention"] as const;
export type CropPosition = (typeof CROP_POSITIONS)[number];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TransformParams {
  w?: number;
  h?: number;
  q?: number;
  fit: Fit;
  crop: CropPosition;
  format?: OutputFormat;
  autoFormat: boolean;
  compress: boolean;
  rect?: Rect;
  bg?: string;
}

const ALLOWED = new Set(["w", "h", "q", "fit", "crop", "format", "fm", "auto", "rect", "bg"]);

function int(name: string, raw: string, min: number, max: number): number {
  if (!/^\d{1,5}$/.test(raw)) throw new ImageError(`"${name}" must be an integer`, 400);
  const n = Number(raw);
  if (n < min || n > max) throw new ImageError(`"${name}" must be between ${min} and ${max}`, 400);
  return n;
}

function oneOf<T extends string>(name: string, raw: string, allowed: readonly T[]): T {
  const v = raw.toLowerCase() === "jpg" ? "jpeg" : raw.toLowerCase();
  if (!(allowed as readonly string[]).includes(v)) {
    throw new ImageError(`"${name}" must be one of: ${allowed.join(", ")}`, 400);
  }
  return v as T;
}

/**
 * Strictly parses Imgix-style query parameters. Unknown, duplicated or out-of-range values are
 * rejected with 400 instead of being silently coerced, so every URL maps to exactly one output.
 */
export function parseTransformParams(sp: URLSearchParams): TransformParams {
  const seen = new Set<string>();
  for (const key of sp.keys()) {
    if (!ALLOWED.has(key)) throw new ImageError(`Unknown parameter "${key}"`, 400);
    if (seen.has(key)) throw new ImageError(`Duplicate parameter "${key}"`, 400);
    seen.add(key);
  }
  const max = LIMITS.maxOutputDimension;
  const get = (k: string) => sp.get(k) ?? undefined;

  const p: TransformParams = { fit: "contain", crop: "center", autoFormat: false, compress: false };
  const w = get("w");
  const h = get("h");
  const q = get("q");
  if (w !== undefined) p.w = int("w", w, 1, max);
  if (h !== undefined) p.h = int("h", h, 1, max);
  if (q !== undefined) p.q = int("q", q, 1, 100);
  const fit = get("fit");
  if (fit !== undefined) p.fit = oneOf("fit", fit, FITS);
  const crop = get("crop");
  if (crop !== undefined) p.crop = oneOf("crop", crop, CROP_POSITIONS);
  const fmt = get("format") ?? get("fm");
  if (seen.has("format") && seen.has("fm")) throw new ImageError(`Use either "format" or "fm", not both`, 400);
  if (fmt !== undefined) p.format = oneOf("format", fmt, OUTPUT_FORMATS);

  const auto = get("auto");
  if (auto !== undefined) {
    for (const part of auto.split(",")) {
      const v = oneOf("auto", part.trim(), ["format", "compress"] as const);
      if (v === "format") p.autoFormat = true;
      else p.compress = true;
    }
  }

  const rect = get("rect");
  if (rect !== undefined) {
    const parts = rect.split(",");
    if (parts.length !== 4) throw new ImageError(`"rect" must be x,y,w,h`, 400);
    const [x, y, rw, rh] = parts.map((v, i) => int("rect", v.trim(), i < 2 ? 0 : 1, 65535));
    p.rect = { x, y, w: rw, h: rh };
  }

  const bg = get("bg");
  if (bg !== undefined) {
    if (!/^[0-9a-fA-F]{6}$/.test(bg)) throw new ImageError(`"bg" must be a 6-digit hex colour without #`, 400);
    p.bg = `#${bg.toLowerCase()}`;
  }

  if ((p.fit === "crop" || p.fit === "fill") && (p.w === undefined || p.h === undefined)) {
    throw new ImageError(`fit=${p.fit} requires both "w" and "h"`, 400);
  }
  return p;
}

/** Picks the output format: auto=format negotiates via Accept, then explicit format, then source format. */
export function negotiateFormat(
  p: TransformParams,
  accept: string | null,
  sourceFormat: string,
  hasAlpha: boolean,
): OutputFormat {
  if (p.autoFormat && accept) {
    if (/image\/avif/i.test(accept)) return "avif";
    if (/image\/webp/i.test(accept)) return "webp";
  }
  if (p.format) return p.format;
  if (sourceFormat === "jpeg" || sourceFormat === "png" || sourceFormat === "webp" || sourceFormat === "avif") {
    return sourceFormat;
  }
  return hasAlpha ? "png" : "jpeg";
}
