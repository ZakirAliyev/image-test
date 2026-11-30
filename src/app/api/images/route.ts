import { connection } from "next/server";
import { errorResponse } from "@/lib/image/http";
import { listUploads } from "@/lib/image/storage";

/** Lists the images in uploads/ (newest first). Read at request time — the folder changes at runtime. */
export async function GET() {
  // Outside try/catch: during the build, connection() rejects on purpose to stop prerendering.
  await connection();
  try {
    return Response.json({ uploads: await listUploads() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
