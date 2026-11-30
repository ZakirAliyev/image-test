import type { NextRequest } from "next/server";
import { CONTENT_TYPE_BY_EXT, errorResponse, SECURITY_HEADERS } from "@/lib/image/http";
import { parseTransformParams } from "@/lib/image/params";
import { readSource } from "@/lib/image/storage";
import { MAX_RESPONSE_BYTES, MIME } from "@/lib/image/config";
import { ImageError } from "@/lib/image/storage";
import { transform } from "@/lib/image/transform";

/**
 * Strategy A + D.
 *   /images/<name>               → the untouched original bytes (baseline, also the next/image source)
 *   /images/<name>?w=..&q=..     → Imgix-style on-the-fly transformation powered by Sharp
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/images/[name]">) {
  try {
    const { name } = await ctx.params;
    const sp = req.nextUrl.searchParams;
    // Parse first so invalid URLs fail fast without reading the file.
    const params = sp.size > 0 ? parseTransformParams(sp) : null;
    const input = await readSource(name);
    // Files can be replaced by hand in samples/ or uploads/, so originals are not marked immutable.
    const cacheControl = "public, max-age=3600, stale-while-revalidate=86400";

    if (!params) {
      const ext = name.split(".").pop()!;
      return new Response(new Uint8Array(input), {
        headers: {
          ...SECURITY_HEADERS,
          "Content-Type": CONTENT_TYPE_BY_EXT[ext],
          "Content-Length": String(input.byteLength),
          "Cache-Control": cacheControl,
          "X-Image-Strategy": "original",
        },
      });
    }

    const r = await transform(input, params, req.headers.get("accept"));
    if (r.data.byteLength > MAX_RESPONSE_BYTES) {
      throw new ImageError("Output exceeds the 4.5 MB serverless response limit — lower w, q or use AVIF/WebP", 413);
    }
    return new Response(new Uint8Array(r.data), {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": MIME[r.format],
        "Content-Length": String(r.data.byteLength),
        "Cache-Control": cacheControl,
        ...(params.autoFormat ? { Vary: "Accept" } : {}),
        "Server-Timing": `transform;dur=${r.ms.toFixed(1)}`,
        "X-Image-Strategy": "url-transform",
        "X-Image-Format": r.format,
        "X-Image-Width": String(r.width),
        "X-Image-Height": String(r.height),
        "X-Image-Quality": String(r.quality),
        "X-Original-Bytes": String(input.byteLength),
        "X-Process-Ms": r.ms.toFixed(1),
        "X-Upscale-Prevented": r.upscalePrevented ? "1" : "0",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
