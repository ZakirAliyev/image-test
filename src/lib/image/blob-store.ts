import { BlobNotFoundError, get, head, list, put } from "@vercel/blob";
import type { SourceInfo } from "./storage";

/**
 * Upload storage on Vercel. Serverless functions have a read-only filesystem, so originals go to
 * Vercel Blob: `uploads/<name>` holds the bytes, `uploads-meta/<name>.json` holds the SourceInfo
 * (so listing never has to download every image).
 */
export function blobEnabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

/** Must match the store's access type chosen in the Vercel dashboard. */
function access(): "public" | "private" {
  return process.env.BLOB_ACCESS === "private" ? "private" : "public";
}

const IMG = (name: string) => `uploads/${name}`;
const META = (name: string) => `uploads-meta/${name}.json`;

async function readBlob(pathname: string): Promise<Buffer | null> {
  const res = await get(pathname, { access: access() });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  return Buffer.from(await new Response(res.stream).arrayBuffer());
}

export async function blobRead(name: string): Promise<Buffer | null> {
  return readBlob(IMG(name));
}

async function blobExists(pathname: string): Promise<boolean> {
  try {
    await head(pathname);
    return true;
  } catch (err) {
    if (err instanceof BlobNotFoundError) return false;
    throw err;
  }
}

/** Stores the image under the first free name from `candidates` (never overwrites). */
export async function blobSave(
  candidates: Iterable<string>,
  data: Buffer,
  contentType: string,
  makeInfo: (name: string) => Promise<SourceInfo>,
): Promise<SourceInfo> {
  for (const name of candidates) {
    if (await blobExists(IMG(name))) continue;
    try {
      await put(IMG(name), data, { access: access(), contentType, addRandomSuffix: false, allowOverwrite: false });
    } catch (err) {
      if (err instanceof Error && /exist/i.test(err.message)) continue; // lost a race for this name
      throw err;
    }
    const info = await makeInfo(name);
    await put(META(name), JSON.stringify({ ...info, uploadedAt: Date.now() }), {
      access: access(),
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    listCache = null;
    return info;
  }
  throw new Error("Could not find a free file name");
}

// list() is a billed "advanced operation": cache the listing per instance for a short time.
let listCache: { at: number; items: SourceInfo[] } | null = null;

export async function blobList(): Promise<SourceInfo[]> {
  if (listCache && Date.now() - listCache.at < 30_000) return listCache.items;
  const { blobs } = await list({ prefix: "uploads-meta/", limit: 200 });
  const items = await Promise.all(
    blobs.map(async (b) => {
      try {
        const buf = await readBlob(b.pathname);
        return buf ? (JSON.parse(buf.toString("utf8")) as SourceInfo & { uploadedAt: number }) : null;
      } catch {
        return null;
      }
    }),
  );
  const sorted = items
    .filter((i): i is SourceInfo & { uploadedAt: number } => i !== null)
    .sort((a, b) => b.uploadedAt - a.uploadedAt)
    .map((i) => ({
      name: i.name,
      bytes: i.bytes,
      width: i.width,
      height: i.height,
      format: i.format,
      hasAlpha: i.hasAlpha,
      isUpload: true,
    }));
  listCache = { at: Date.now(), items: sorted };
  return sorted;
}
