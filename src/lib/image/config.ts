import path from "node:path";

export * from "./shared";

const ROOT = process.cwd();
export const SAMPLES_DIR = path.join(ROOT, "samples");
export const DATA_DIR = path.join(ROOT, ".lab-data");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
export const VARIANTS_DIR = path.join(DATA_DIR, "variants");

