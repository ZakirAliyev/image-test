import os from "node:os";
import path from "node:path";

export * from "./shared";

const ROOT = process.cwd();
export const SAMPLES_DIR = path.join(ROOT, "samples");
/** Generated benchmark files. On Vercel only /tmp is writable (ephemeral, per instance). */
export const DATA_DIR = process.env.VERCEL ? path.join(os.tmpdir(), "image-lab") : path.join(ROOT, ".lab-data");
/** Your uploaded originals, kept permanently under their (slugified) file names. */
export const UPLOADS_DIR = path.join(ROOT, "uploads");
export const VARIANTS_DIR = path.join(DATA_DIR, "variants");


/** Vercel functions reject request/response bodies over 4.5 MB, so uploads are capped lower there. */
export const UPLOAD_LIMIT_BYTES = process.env.VERCEL ? 4 * 1024 * 1024 : 20 * 1024 * 1024;
export const MAX_RESPONSE_BYTES = process.env.VERCEL ? Math.floor(4.4 * 1024 * 1024) : Infinity;
