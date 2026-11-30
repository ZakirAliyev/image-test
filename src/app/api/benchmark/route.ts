import type { NextRequest } from "next/server";
import { IMAGE_NAME_RE, VARIANT_WIDTHS } from "@/lib/image/config";
import { runBenchmark, type BenchEvent } from "@/lib/image/benchmark";
import { errorResponse } from "@/lib/image/http";
import { ImageError } from "@/lib/image/storage";

function q(v: unknown, name: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 100) {
    throw new ImageError(`quality.${name} must be an integer 1-100`, 400);
  }
  return v;
}

/** Streams benchmark rows as NDJSON so the dashboard can render progress as each file is measured. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) throw new ImageError("Expected a JSON body", 400);
    const name = String(body.name ?? "");
    if (!IMAGE_NAME_RE.test(name)) throw new ImageError("Invalid image name", 400);
    const quality = (body.quality ?? {}) as Record<string, unknown>;
    const refWidth = Number(body.refWidth);
    if (!(VARIANT_WIDTHS as readonly number[]).includes(refWidth)) {
      throw new ImageError(`refWidth must be one of ${VARIANT_WIDTHS.join(", ")}`, 400);
    }
    const gen = runBenchmark(name, {
      quality: { jpeg: q(quality.jpeg, "jpeg"), webp: q(quality.webp, "webp"), avif: q(quality.avif, "avif") },
      compress: body.compress === true,
      refWidth,
      origin: req.nextUrl.origin,
    });

    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await gen.next();
          if (done) controller.close();
          else controller.enqueue(enc.encode(JSON.stringify(value) + "\n"));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const evt: BenchEvent = { type: "error", message };
          controller.enqueue(enc.encode(JSON.stringify(evt) + "\n"));
          controller.close();
        }
      },
      async cancel() {
        await gen.return(undefined);
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
