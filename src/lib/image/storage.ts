import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import { ACCEPTED_INPUT_FORMATS, IMAGE_NAME_RE, LIMITS, SAMPLES_DIR, UPLOADS_DIR } from "./config";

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

/** Joins an allowlisted name onto a directory and verifies the result stays directly inside it. */
function safeJoin(dir: string, name: string): string {
  if (!IMAGE_NAME_RE.test(name)) throw new ImageError("Invalid image name", 400);
  const file = path.resolve(dir, name);
  if (path.dirname(file) !== dir) throw new ImageError("Invalid image name", 400);
  return file;
}

async function exists(file: string): Promise<boolean> {
  return fs.stat(file).then((s) => s.isFile(), () => false);
}

/**
 * Finds an image by its public name: first in samples/, then in uploads/.
 * Only names matching IMAGE_NAME_RE are accepted — no traversal possible.
 */
export async function locate(name: string): Promise<{ file: string; isUpload: boolean }> {
  const sample = safeJoin(SAMPLES_DIR, name);
  if (await exists(sample)) return { file: sample, isUpload: false };
  const upload = safeJoin(UPLOADS_DIR, name);
  if (await exists(upload)) return { file: upload, isUpload: true };
  throw new ImageError("Image not found", 404);
}

export async function readSource(name: string): Promise<Buffer> {
  return fs.readFile((await locate(name)).file);
}

export function formatLabel(meta: Metadata): string {
  if (meta.format === "heif") return meta.compression === "av1" ? "avif" : "heif";
  return meta.format ?? "unknown";
}

export async function describe(name: string, buf?: Buffer, isUpload?: boolean): Promise<SourceInfo> {
  let data = buf;
  if (!data || isUpload === undefined) {
    const loc = await locate(name);
    data ??= await fs.readFile(loc.file);
    isUpload ??= loc.isUpload;
  }
  const meta = await sharp(data, { limitInputPixels: LIMITS.inputPixels }).metadata();
  return {
    name,
    bytes: data.byteLength,
    width: meta.autoOrient.width,
    height: meta.autoOrient.height,
    format: formatLabel(meta),
    hasAlpha: meta.hasAlpha,
    isUpload,
  };
}

async function listDir(dir: string, isUpload: boolean): Promise<SourceInfo[]> {
  let names: string[] = [];
  try {
    names = (await fs.readdir(dir)).filter((n) => IMAGE_NAME_RE.test(n)).sort();
  } catch {
    return [];
  }
  const out = await Promise.all(
    names.map(async (n) => {
      try {
        return await describe(n, await fs.readFile(path.join(dir, n)), isUpload);
      } catch {
        return null; // skip unreadable / non-image files someone dropped into the folder
      }
    }),
  );
  return out.filter((s): s is SourceInfo => s !== null);
}

export function listSamples(): Promise<SourceInfo[]> {
  return listDir(SAMPLES_DIR, false);
}

/** Newest first, so a fresh upload appears at the top. */
export async function listUploads(): Promise<SourceInfo[]> {
  const items = await listDir(UPLOADS_DIR, true);
  const mtimes = new Map(
    await Promise.all(items.map(async (s) => [s.name, (await fs.stat(path.join(UPLOADS_DIR, s.name))).mtimeMs] as const)),
  );
  return items.sort((a, b) => mtimes.get(b.name)! - mtimes.get(a.name)!);
}

/** "My Holiday Photo (1).JPG" → "my-holiday-photo-1" */
export function slugify(filename: string): string {
  const base = filename.replace(/\.[^.]*$/, "");
  const slug = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ə/g, "e")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug || "image";
}

/** Validates bytes by content sniffing (never trusting MIME type or extension) and stores them in uploads/. */
export async function saveUpload(data: Buffer, originalName: string): Promise<SourceInfo> {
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

  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const ext = fmt === "jpeg" ? "jpg" : fmt === "heif" ? "avif" : fmt;
  const slug = slugify(originalName);
  // Never reuse a name (in either folder): URLs stay stable and caches never serve another image.
  for (let i = 1; i <= 1000; i++) {
    const name = `${slug}${i === 1 ? "" : `-${i}`}.${ext}`;
    const file = safeJoin(UPLOADS_DIR, name);
    if (await exists(safeJoin(SAMPLES_DIR, name))) continue;
    try {
      // "wx" fails if the file exists, so two concurrent uploads can't claim the same name.
      await fs.writeFile(file, data, { flag: "wx", mode: 0o644 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw err;
    }
    return describe(name, data, true);
  }
  throw new ImageError("Could not find a free file name", 409);
}

/** Variant folder name: "photo.jpg" → "photo-jpg" (keeps photo.jpg and photo.png apart). */
export function stem(name: string): string {
  return name.replace(/\.([a-z0-9]+)$/, "-$1");
}
