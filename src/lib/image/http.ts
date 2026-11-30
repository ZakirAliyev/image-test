import { ImageError } from "./storage";

export const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
};

export function errorResponse(err: unknown): Response {
  if (err instanceof ImageError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/input (buffer|file)|unsupported image format|pixel limit|corrupt|premature end/i.test(msg)) {
    return Response.json({ error: `Could not process image: ${msg}` }, { status: 422 });
  }
  console.error("[image-lab]", err);
  // The detail makes hosting problems (e.g. read-only filesystem, missing storage) diagnosable.
  return Response.json({ error: "Internal error while processing the image", detail: msg.slice(0, 300) }, { status: 500 });
}

export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};
