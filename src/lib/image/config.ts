import path from "node:path";

export * from "./shared";

const ROOT = process.cwd();
export const SAMPLES_DIR = path.join(ROOT, "samples");
export const DATA_DIR = path.join(ROOT, ".lab-data");
/** Your uploaded originals, kept permanently under their (slugified) file names. */
export const UPLOADS_DIR = path.join(ROOT, "uploads");
export const VARIANTS_DIR = path.join(DATA_DIR, "variants");

