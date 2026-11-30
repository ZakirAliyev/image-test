import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import {
  ACCEPTED_INPUT_FORMATS,
  IMAGE_NAME_RE,
  LIMITS,
  SAMPLES_DIR,
  UPLOADS_DIR,
  VARIANTS_DIR,
} from "./config";

sharp.cache({ memory: 64, files: 0, items: 50 });

export class ImageError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export interface SourceInfo {
  name: string;
  bytes: number;
  width: number;
  height: number;
  format: string;
  hasAlpha: boolean;
  isUpload: boolean;
}

/**
 * Resolves a public image name to a file path. Only names matching IMAGE_NAME_RE are accepted
 * and the resolved path must stay inside the samples/uploads directory — no traversal possible.
 */
export function resolveSourcePath(name: string): string {
  if (!IMAGE_NAME_RE.test(name)) throw new ImageError("Invalid image name", 400);
  const dir = name.startsWith("u-") ? UPLOADS_DIR : SAMPLES_DIR;
  const file = path.resolve(dir, name);
  if (path.dirname(file) !== dir) throw new ImageError("Invalid image name", 400);
  return file;
}

export async function readSource(name: string): Promise<Buffer> {
  const file = resolveSourcePath(name);
  try {
    return await fs.readFile(file);
  } catch {
    throw new ImageError("Image not found", 404);
  }
}

export function formatLabel(meta: Metadata): string {
  if (meta.format === "heif") return meta.compression === "av1" ? "avif" : "heif";
  return meta.format ?? "unknown";
}

export async function describe(name: string, buf?: Buffer): Promise<SourceInfo> {
  const data = buf ?? (await readSource(name));
  const meta = await sharp(data, { limitInputPixels: LIMITS.inputPixels }).metadata();
  return {
    name,
    bytes: data.byteLength,
    width: meta.autoOrient.width,
    height: meta.autoOrient.height,
    format: formatLabel(meta),
    hasAlpha: meta.hasAlpha,
    isUpload: name.startsWith("u-"),
  };
}

export async function listSamples(): Promise<SourceInfo[]> {
  let names: string[] = [];
  try {
    names = (await fs.readdir(SAMPLES_DIR)).filter((n) => IMAGE_NAME_RE.test(n)).sort();
  } catch {
    return [];
  }
  return Promise.all(names.map((n) => describe(n)));
}

/** Validates bytes by content sniffing (never trusting MIME type or extension) and stores them. */
export async function saveUpload(data: Buffer): Promise<SourceInfo> {
  if (data.byteLength === 0) throw new ImageError("The file is empty", 400);
  if (data.byteLength > LIMITS.uploadBytes) throw new ImageError("File exceeds the 20 MB limit", 413);

  let meta: Metadata;
  try {
    meta = await sharp(data, { limitInputPixels: LIMITS.inputPixels }).metadata();
  } catch (err) {
    const msg = err instanceof Error && /pixel limit/i.test(err.message);
    throw new ImageError(msg ? "Image exceeds the 50 megapixel limit" : "Not a valid image file", 415);
  }
  const fmt = meta.format as string | undefined;
  if (!fmt || !(ACCEPTED_INPUT_FORMATS as readonly string[]).includes(fmt) || (fmt === "heif" && meta.compression !== "av1")) {
    throw new ImageError(`Unsupported format "${fmt ?? "unknown"}". Use JPEG, PNG, WebP or AVIF.`, 415);
  }
  if (!meta.width || !meta.height || meta.width * meta.height > LIMITS.inputPixels) {
    throw new ImageError("Image exceeds the 50 megapixel limit", 413);
  }
  // Fully decode once so truncated/corrupt files are rejected up front.
  try {
    await sharp(data, { limitInputPixels: LIMITS.inputPixels, failOn: "error" }).resize(16).raw().toBuffer();
  } catch {
    throw new ImageError("Image data is corrupt or truncated", 415);
  }

  await cleanupUploads();
  const ext = fmt === "jpeg" ? "jpg" : fmt === "heif" ? "avif" : fmt;
  const name = `u-${randomUUID()}.${ext}`;
  const file = resolveSourcePath(name);
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, data, { mode: 0o600 });
  await fs.rename(tmp, file);
  return describe(name, data);
}

/** Deletes expired uploads (and their generated variants) and caps the total count. */
export async function cleanupUploads(): Promise<void> {
  let entries: string[];
  try {
    entries = await fs.readdir(UPLOADS_DIR);
  } catch {
    return;
  }
  const now = Date.now();
  const stats = await Promise.all(
    entries.map(async (n) => ({ n, s: await fs.stat(path.join(UPLOADS_DIR, n)).catch(() => null) })),
  );
  const live = stats.filter((e) => e.s).sort((a, b) => b.s!.mtimeMs - a.s!.mtimeMs);
  const doomed = live.filter((e, i) => now - e.s!.mtimeMs > LIMITS.uploadTtlMs || i >= LIMITS.maxUploads - 1 || e.n.endsWith(".tmp"));
  await Promise.all(
    doomed.map(async ({ n }) => {
      await fs.rm(path.join(UPLOADS_DIR, n), { force: true });
      await fs.rm(path.join(VARIANTS_DIR, stem(n)), { recursive: true, force: true });
    }),
  );
}

export function stem(name: string): string {
  return name.replace(/\.[a-z0-9]+(\.\d+\.tmp)?$/, "");
}
