import { performance } from "node:perf_hooks";
import sharp, { type Sharp } from "sharp";
import { DEFAULT_QUALITY, LIMITS, type OutputFormat } from "./config";
import { negotiateFormat, type TransformParams } from "./params";
import { formatLabel, ImageError } from "./storage";
import { withJobSlot } from "./limit";

export interface TransformResult {
  data: Buffer;
  format: OutputFormat;
  width: number;
  height: number;
  quality: number;
  ms: number;
  upscalePrevented: boolean;
}

export function openImage(input: Buffer): Sharp {
  return sharp(input, { limitInputPixels: LIMITS.inputPixels, autoOrient: true, failOn: "error" }).timeout({
    seconds: LIMITS.processTimeoutSeconds,
  });
}

/** Applies encoder settings. `compress` trades CPU for size without lowering quality further. */
export function encode(img: Sharp, format: OutputFormat, quality: number, compress: boolean): Sharp {
  switch (format) {
    case "jpeg":
      return img.jpeg({ quality, mozjpeg: compress, progressive: compress });
    case "webp":
      return img.webp({ quality, effort: compress ? 6 : 4, smartSubsample: compress });
    case "avif":
      return img.avif({ quality, effort: compress ? 4 : 2 });
    case "png":
      return img.png({ compressionLevel: compress ? 9 : 6, palette: quality < 100, quality });
  }
}

/** Runs one URL-driven transformation (strategy D). Never upscales beyond the source pixels. */
export function transform(input: Buffer, p: TransformParams, accept: string | null): Promise<TransformResult> {
  return withJobSlot(async () => {
    const t0 = performance.now();
    const meta = await sharp(input, { limitInputPixels: LIMITS.inputPixels }).metadata();
    const srcW = meta.autoOrient.width;
    const srcH = meta.autoOrient.height;
    const format = negotiateFormat(p, accept, formatLabel(meta), meta.hasAlpha);
    const quality = p.q ?? DEFAULT_QUALITY[format];
    let upscalePrevented = false;

    let img = openImage(input);
    let bw = srcW;
    let bh = srcH;
    if (p.rect) {
      const { x, y, w, h } = p.rect;
      if (x + w > srcW || y + h > srcH) {
        throw new ImageError(`"rect" exceeds the source bounds (${srcW}×${srcH})`, 400);
      }
      img = img.extract({ left: x, top: y, width: w, height: h });
      bw = w;
      bh = h;
    }

    const alphaOut = format !== "jpeg";
    const background = p.bg ?? (alphaOut ? { r: 255, g: 255, b: 255, alpha: 0 } : "#ffffff");

    if (p.w !== undefined || p.h !== undefined) {
      if (p.w !== undefined && p.h !== undefined) {
        const { w, h } = p;
        if (p.fit === "crop") {
          // Exact box. If the box is larger than the source, shrink the box (same aspect) instead of upscaling.
          const s = Math.max(w / bw, h / bh);
          const tw = s > 1 ? Math.max(1, Math.round(w / s)) : w;
          const th = s > 1 ? Math.max(1, Math.round(h / s)) : h;
          upscalePrevented = s > 1;
          const position =
            p.crop === "entropy" ? sharp.strategy.entropy : p.crop === "attention" ? sharp.strategy.attention : "centre";
          img = img.resize(tw, th, { fit: "cover", position });
        } else if (p.fit === "fill") {
          // Letterbox into exactly w×h; the image itself is never enlarged.
          const s = Math.min(w / bw, h / bh, 1);
          upscalePrevented = Math.min(w / bw, h / bh) > 1;
          const rw = Math.max(1, Math.round(bw * s));
          const rh = Math.max(1, Math.round(bh * s));
          const top = Math.floor((h - rh) / 2);
          const left = Math.floor((w - rw) / 2);
          img = img
            .resize(rw, rh, { fit: "fill" })
            .extend({ top, bottom: h - rh - top, left, right: w - rw - left, background });
        } else {
          upscalePrevented = p.fit === "cover" ? Math.max(w / bw, h / bh) > 1 : Math.min(w / bw, h / bh) > 1;
          img = img.resize(w, h, { fit: p.fit === "cover" ? "outside" : "inside", withoutEnlargement: true });
        }
      } else {
        upscalePrevented = (p.w ?? 0) > bw || (p.h ?? 0) > bh;
        img = img.resize(p.w ?? null, p.h ?? null, { fit: "inside", withoutEnlargement: true });
      }
    }

    if (!alphaOut && meta.hasAlpha) img = img.flatten({ background });

    try {
      const { data, info } = await encode(img, format, quality, p.compress).toBuffer({ resolveWithObject: true });
      return {
        data,
        format,
        width: info.width,
        height: info.height,
        quality,
        ms: performance.now() - t0,
        upscalePrevented,
      };
    } catch (err) {
      if (err instanceof ImageError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ImageError(/timeout/i.test(msg) ? "Processing timed out" : `Transformation failed: ${msg}`, 422);
    }
  });
}
