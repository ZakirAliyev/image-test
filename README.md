# image-test

**Image Optimization Lab.** A local Next.js app that compares production image-delivery strategies side by side. Every number it shows comes from a real file or a real HTTP request.

| | Strategy | Where |
|---|---|---|
| A | **Original**: untouched bytes, the baseline | `GET /images/<name>` |
| B | **Next.js Image**: `next/image` + built-in optimizer (AVIF → WebP) | `/_next/image`, hero + responsive demo |
| C | **Sharp variants**: pre-generated JPEG/WebP/AVIF at 320–1920px | `POST /api/benchmark` → `.lab-data/variants/` |
| D | **URL transformations**: Imgix/Prismic-style on-the-fly transforms | `GET /images/<name>?w=…&q=…` |

> D only shows how image CDNs transform originals through URL parameters. It runs on this one Node process, with no edge cache and no global distribution. It is **not** a CDN.

## Quick start

Requires Node 20.9+.

```bash
npm install
npm run samples   # downloads 3 photos from picsum.photos and builds a transparent PNG (already committed in samples/)
npm run dev       # http://localhost:3000
```

Production:

```bash
npm run build
npm start
```

## Deploying to Vercel

Vercel functions have a **read-only filesystem** (only `/tmp` is writable) and a **4.5 MB request/response body limit**. The app adapts automatically when `VERCEL` is set:

| | Local (`npm run dev` / `npm start`) | Vercel |
|---|---|---|
| Uploaded originals | `uploads/` folder | **Vercel Blob** (`uploads/<name>` + `uploads-meta/<name>.json`) |
| Benchmark files | `.lab-data/variants/` | `/tmp/image-lab/variants/` (ephemeral, per instance) |
| Upload limit | 20 MB | 4 MB |
| Samples | `samples/` | `samples/` (bundled with the functions) |

**One-time setup for uploads:**

1. In Vercel, open your project → **Storage** → **Create** → **Blob**, and connect it to the project. This adds `BLOB_READ_WRITE_TOKEN`.
2. If you created a **private** store, add the environment variable `BLOB_ACCESS=private` (the default is `public`).
3. Redeploy.

Without a Blob store, everything except uploading still works, and uploads return a 503 that explains this.

`vercel.json` sets:

- the region (`fra1`, Frankfurt, closest to the Caucasus; change it if your users are elsewhere);
- `maxDuration` 300 s for the benchmark (needs Fluid compute, the default for new projects; on the legacy Hobby runtime use 60) and 60 s for uploads and transforms;
- `no-store` for `/api/*`.

On Vercel, `/_next/image` is served by Vercel's Image Optimization, which counts toward your plan's quota. The benchmark reports `x-vercel-cache` instead of `x-nextjs-cache`. Preview deployments with Deployment Protection return 401 to the benchmark's self-request for `/_next/image`, which the benchmark reports as a skip note.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build / server |
| `npm test` | Starts `next start` on :3123, runs the 33 integration tests, stops the server (**run `npm run build` first**) |
| `BASE_URL=http://localhost:3000 node --test --test-concurrency=1 tests/` | Runs the tests against a server that is already running |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint |
| `npm run samples` | Re-creates the sample images |

## The dashboard

1. **Source**: upload (drag and drop or browse) or pick a sample. Uploads are **saved permanently to `uploads/`** under a readable name taken from the file name (`My Photo.JPG` → `uploads/my-photo.jpg`; a second file with the same name becomes `my-photo-2.jpg`, so nothing is ever overwritten). They stay in the list after a reload. You can also copy images straight into `uploads/` if their names are lowercase `a-z`, `0-9` and `-` with a `.jpg/.jpeg/.png/.webp/.avif` extension. Shows the original's dimensions, format, alpha and byte size. The hero next to it is a `next/image` with `loading="eager"` + `fetchPriority="high"` (the LCP element). It reports the width, format and bytes the browser actually received.
2. **Versions**: every width (320…1920 plus full size) × format (AVIF/WebP/JPEG, plus PNG) of the selected image as a direct URL, such as `http://localhost:3000/images/my-photo.jpg?w=800&format=webp&q=70`. Each one has Copy, Open and Download. **Measure all versions** fetches each URL and fills in the real size, dimensions, reduction vs. the original and encode time. The quality and `auto=compress` settings apply to all URLs.
3. **Transformation playground (D)**: format (auto/AVIF/WebP/JPEG/PNG), quality 1–100, width, height, aspect ratio, fit mode, crop anchor and `auto=compress`. Each change builds a URL, fetches it (debounced, stale requests aborted) and shows original vs transformed side by side, at *Fit* or *100%* zoom. Stats include size, dimensions, reduction `((orig − opt) / orig) × 100`, server processing time and round-trip time.
4. **Benchmark (A/B/C)**: streams rows as each file is produced.
   - The original.
   - Sharp full-size re-encodes, which isolate the codec alone.
   - Real `/_next/image` responses for AVIF-, WebP- and legacy browsers.
   - Sharp variants at the same reference width as Next.js (like-for-like), with a size-by-width chart and the full variant matrix.
   - Columns: format, dimensions, file size, reduction, **bpp** (bits per pixel, size normalised by resolution), **PSNR** and processing time. Each row has a preview that links to the exact file.
5. **Responsive delivery**: real iframes at 375/768/1440px load the same page with `srcset` + `sizes`, as either `next/image` (B) or a hand-built `<picture>` over the Sharp variants (C). Each frame reports `currentSrc`, the decoded size, the rendered width and the bytes from the Resource Timing API.

### Measured vs estimated

Values tagged **measured** come from generated files or real requests. The only **estimate** is "Download on 4G", which is measured bytes ÷ an assumed 9 Mbps link. It is labelled with that assumption.

## URL transformation API

`GET /images/<name>?<params>`. With no query string you get the original bytes.

| Param | Values | Notes |
|---|---|---|
| `w`, `h` | 1–4096 | Never upscales. If the request is bigger than the source, the output stays at source size and `X-Upscale-Prevented: 1` is set |
| `q` | 1–100 | Defaults: AVIF 50, WebP 75, JPEG 75 (AVIF's scale differs, so q50 ≈ JPEG q75–80 visually) |
| `fit` | `contain` (default), `cover`, `crop`, `fill` | `contain`: fits inside w×h. `cover`: covers w×h with no crop. `crop`: exact w×h, cropped. `fill`: fits and pads to exact w×h |
| `crop` | `center`, `entropy`, `attention` | Anchor for `fit=crop` |
| `format` / `fm` | `avif`, `webp`, `jpeg`/`jpg`, `png` | |
| `auto` | `format`, `compress` (comma list) | `format`: negotiated from `Accept` (AVIF → WebP → explicit `format` → source format), with `Vary: Accept`. `compress`: mozjpeg + progressive, higher WebP/AVIF effort, PNG palette |
| `rect` | `x,y,w,h` | Source-pixel crop applied before resizing. Must stay inside the image |
| `bg` | `rrggbb` | Padding colour for `fit=fill` and the flatten colour for JPEG output |

Example: `/images/landscape-large.jpg?auto=format,compress&w=1200&h=400&fit=crop&q=75`

`<name>` can be any file in `samples/` or `uploads/` (samples win if both exist). `GET /api/images` lists everything in `uploads/`, newest first.

Response headers: `X-Image-Width/Height/Format/Quality`, `X-Original-Bytes`, `X-Process-Ms`, `Server-Timing`.

Unknown, duplicated or out-of-range parameters return **400** instead of being silently coerced. That way every URL maps to exactly one output, and junk parameters can't be used to bust the cache.

## Architecture

```
src/
  lib/image/
    shared.ts      client-safe constants (widths, formats, limits, default qualities)
    config.ts      + server-only paths (samples/, uploads/, .lab-data/)
    storage.ts     name allowlist → safe path, upload validation/sniffing, readable unique names
    blob-store.ts  Vercel Blob storage for uploads (used when a Blob token is configured)
    params.ts      strict query-param parser + Accept negotiation
    transform.ts   Sharp pipeline (orient → rect → resize/fit → flatten → encode)
    benchmark.ts   variant generation, Next.js optimizer measurement, PSNR, manifest
    limit.ts       concurrency gate (3 parallel transforms)
    http.ts        error → status mapping, security headers
  app/
    page.tsx                       dashboard (sample metadata cached with 'use cache')
    frame/page.tsx                 page rendered inside the responsive iframes
    images/[name]/route.ts         A + D
    api/upload/route.ts            uploads → uploads/<name>
    api/images/route.ts            lists uploads/
    api/benchmark/route.ts         NDJSON stream of benchmark rows
    variants/[stem]/[file]/route.ts  serves generated Sharp files
  components/                      dashboard UI (client components; versions-panel.tsx = URL list)
uploads/                           your uploaded originals (git-ignored, kept locally)
tests/lab.test.mjs                 integration tests (Node test runner + Sharp decoding)
```

All image processing happens on the server, and the UI only calls the HTTP endpoints. `next.config.ts` sets:

- `formats: ['image/avif', 'image/webp']`.
- `deviceSizes` equal to the Sharp widths (320…1920), so B and C can be compared at identical widths.
- `qualities: [50, 60, 75, 85, 90]`, which Next 16 requires.
- `minimumCacheTTL` of 1 day. Upload names are human-readable and a file can be replaced by hand, so a 30-day TTL could serve a stale optimized copy. In production, content-hashed names plus a 30+ day TTL is the better trade-off.
- `localPatterns: [{ pathname: '/images/**', search: '' }]`. Next.js can only optimize originals, never `?w=…` URLs, which **prevents double optimization**.

### Security and resource limits

- Image names must match `^[a-z0-9][a-z0-9-]{0,79}\.(jpg|jpeg|png|webp|avif)$`, and the resolved path must sit directly inside `samples/` or `.lab-data/uploads/`. No traversal is possible, and the variant routes are checked the same way.
- Uploads: 20 MB and 50 MP max. The format is detected from the bytes (never the extension or MIME type), and only JPEG/PNG/WebP/AVIF are accepted. The file is fully decoded once to reject truncated or corrupt data, then stored under a slugified name. It is written with an exclusive-create flag, so concurrent uploads can't overwrite each other. SVG, GIF and TIFF are rejected.
- `uploads/` is never cleaned automatically, and it is git-ignored so personal images aren't pushed. Generated benchmark variants live in `.lab-data/variants/` and can be deleted at any time.
- Sharp: `limitInputPixels`, a 30 s timeout, a bounded libvips cache, and at most 3 concurrent jobs. Image responses carry `nosniff` and a sandboxing CSP.

## How to compare the benchmark results

1. Pick an image and click **Run benchmark**. Keep the reference width at 1280 (or the closest the source allows).
2. **Codec only**: compare the three *Sharp · full size* rows. Same pixels, different encoder. Look at size together with PSNR.
3. **Next.js vs Sharp**: compare *Next.js Image · AVIF/WebP* against *Sharp · AVIF/WebP <ref>w*. They have the same dimensions, so bpp and bytes are directly comparable. Next.js processing time is an HTTP round-trip. `cache HIT` means the result was served from `.next/cache/images` and says nothing about encode cost; rebuild or clear that folder to measure a cold encode.
4. **Responsive savings**: the chart and variant matrix show how bytes grow with width. In the responsive demo, compare what each viewport downloaded against the original size.
5. **Quality**: PSNR is computed in RGB against a lossless resize of the original at the same dimensions. Roughly, ≥ 40 dB is usually indistinguishable and 35–40 dB is good. PSNR is a crude metric that doesn't model perception, so always check the side-by-side view at **100%** as well.
6. Re-run with different qualities and *Encoder effort* to see the size/CPU trade-off.

## What the tests cover

`npm test` runs 33 integration tests over HTTP and decodes every output with Sharp:

- **Originals**: served byte-identical, correct type and dimensions. The samples cover a 5000×3333 JPEG, a 1600×2400 portrait JPEG, a 3000×2000 WebP and a 1600×1000 PNG with alpha.
- **Formats and sizes**: each sample to JPEG/WebP/AVIF at 320w, giving valid files with the aspect ratio kept.
- **Transparency**: kept in PNG/WebP/AVIF output (transparent corner pixel); JPEG output is flattened to white.
- **Geometry**: exact output size for every fit mode, entropy/attention crops, `rect` extraction and out-of-bounds rejection, and no upscaling.
- **Quality**: q30 < q60 < q90 in bytes for every format.
- **Negotiation**: `auto=format` by `Accept`, plus `Vary`.
- **Statistics**: compression figures match file sizes.
- **Rejected input**: 15 kinds of invalid or malicious URLs, including traversal attempts.
- **Uploads**: saved to `uploads/` byte-for-byte, content-sniffed (a PNG named `.jpg` is stored as `.png`), JPEG/WebP/AVIF accepted. Readable names (`ZZ … Şəkil (1).JPG` → `zz-…-sekil-1.jpg`), no overwrite on a repeated name (`-2`), listed newest first, and any version retrievable by URL. Files the tests create are deleted afterwards. GIF, TIFF, SVG, text, truncated, empty and >20 MB files are rejected, as is a non-multipart body.
- **Next.js optimizer**: returns AVIF/WebP at configured widths, and refuses transformed URLs and widths not in the allowlist.
- **Benchmark**: correct variant count, and 1920 is skipped for a 1600px source. Every variant's bytes, format and dimensions match the decoded file. Manifest and PSNR are present.
- **Responsive markup**: frames emit the expected `srcset`/`sizes` for both strategies.

## Known limitations

- D runs on one local process with no persistent cache for transforms beyond HTTP `Cache-Control`. Repeated requests re-encode, and there's no edge or CDN layer.
- Processing times depend on this machine and on load. AVIF encodes are CPU-heavy, so effort is lowered for interactivity (`compress` = effort 4, otherwise 2).
- PSNR doesn't model perception, and Next.js vs Sharp PSNR includes small differences between resampling kernels. No SSIM or Butteraugli.
- Resource Timing sizes can read 0 when a response comes from the memory cache. The UI then shows "size n/a". Browsers may also reuse a larger cached candidate from `srcset`, which is real browser behaviour.
- Animated WebP/AVIF: only the first frame is processed.
- The upload limit is enforced after the multipart body is parsed (plus an early `Content-Length` check). Production deployments should also limit body size at the proxy.
- On Vercel, uploads over 4 MB are rejected because of the platform's body limit. Supporting bigger files would need direct browser-to-Blob uploads, and originals over 4.5 MB would have to be served from the Blob URL. Benchmark files live in `/tmp`, so a preview can 404 if a different function instance serves it. Re-run the benchmark in that case.
- There is no delete button. Remove files from `uploads/` by hand. If you replace a file under the same name, `next/image` may serve the old optimized copy for up to 1 day (clear `.next/cache/images` to force it).
- Sample photos come from picsum.photos (Unsplash licence). The `npm run samples` script falls back to synthetic images when offline.
