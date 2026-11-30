import fs from "node:fs/promises";
import path from "node:path";
import { VARIANTS_DIR } from "@/lib/image/config";
import { CONTENT_TYPE_BY_EXT, errorResponse, SECURITY_HEADERS } from "@/lib/image/http";
import { ImageError } from "@/lib/image/storage";

const STEM_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const FILE_RE = /^[a-z0-9][a-z0-9-]{0,40}\.(jpg|png|webp|avif)$/;

/** Serves files written by the Sharp benchmark (strategy C). URLs carry ?v=<run> so they can be cached. */
export async function GET(_req: Request, ctx: RouteContext<"/variants/[stem]/[file]">) {
  try {
    const { stem, file } = await ctx.params;
    if (!STEM_RE.test(stem) || !FILE_RE.test(file)) throw new ImageError("Invalid variant path", 400);
    const dir = path.resolve(VARIANTS_DIR, stem);
    const target = path.resolve(dir, file);
    if (path.dirname(dir) !== VARIANTS_DIR || path.dirname(target) !== dir) throw new ImageError("Invalid variant path", 400);
    const data = await fs.readFile(target).catch(() => {
      throw new ImageError("Variant not found — run the benchmark first", 404);
    });
    return new Response(new Uint8Array(data), {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": CONTENT_TYPE_BY_EXT[file.split(".").pop()!],
        "Content-Length": String(data.byteLength),
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
