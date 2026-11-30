// Integration tests: exercise the real HTTP endpoints and decode every output with Sharp.
// Run with `npm test` (starts a production server) or BASE_URL=http://localhost:3000 node --test tests/
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SAMPLES = path.join(process.cwd(), "samples");
const UPLOADS = path.join(process.cwd(), "uploads");
const VARIANTS = path.join(process.cwd(), ".lab-data", "variants");
const AVIF_ACCEPT = "image/avif,image/webp,image/*,*/*;q=0.8";

async function get(urlPath, headers = {}) {
  const res = await fetch(BASE + urlPath, { headers });
  const body = Buffer.from(await res.arrayBuffer());
  return { res, body };
}
async function img(urlPath, headers) {
  const { res, body } = await get(urlPath, headers);
  assert.equal(res.status, 200, `${urlPath} → ${res.status} ${body.toString().slice(0, 200)}`);
  const meta = await sharp(body).metadata();
  return { res, body, meta, format: meta.format === "heif" ? "avif" : meta.format };
}
async function pixel(buf, x, y) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * 4;
  return { r: data[i], g: data[i + 1], b: data[i + 2], a: data[i + 3] };
}
// Files the tests put into uploads/ are removed afterwards, so your own uploads are never touched.
const created = new Set();
after(async () => {
  for (const name of created) {
    await fs.rm(path.join(UPLOADS, name), { force: true });
    await fs.rm(path.join(VARIANTS, name.replace(/\.([a-z0-9]+)$/, "-$1")), { recursive: true, force: true });
  }
});

async function upload(buf, filename, type = "application/octet-stream") {
  const form = new FormData();
  form.append("file", new Blob([buf], { type }), filename);
  const res = await fetch(`${BASE}/api/upload`, { method: "POST", body: form });
  const json = await res.json();
  if (res.ok) created.add(json.name);
  return { res, json };
}

const SAMPLE_DIMS = {
  "landscape-large.jpg": [5000, 3333, "jpeg"], // large JPEG, landscape
  "portrait.jpg": [1600, 2400, "jpeg"], // portrait
  "city.webp": [3000, 2000, "webp"], // WebP
  "badge-alpha.png": [1600, 1000, "png"], // PNG with transparency
};

describe("A · originals", () => {
  for (const [name, [w, h, fmt]] of Object.entries(SAMPLE_DIMS)) {
    test(`${name} is served byte-for-byte with correct type`, async () => {
      const { res, body, meta, format } = await img(`/images/${name}`);
      const disk = await fs.readFile(path.join(SAMPLES, name));
      assert.ok(body.equals(disk), "bytes differ from file on disk");
      assert.equal(format, fmt);
      assert.equal(meta.width, w);
      assert.equal(meta.height, h);
      assert.match(res.headers.get("content-type"), new RegExp(fmt === "jpeg" ? "jpeg" : fmt));
    });
  }
});

describe("D · URL transformations", () => {
  for (const [name, [w, h]] of Object.entries(SAMPLE_DIMS)) {
    for (const fmt of ["jpeg", "webp", "avif"]) {
      test(`${name} → ${fmt} 320w keeps aspect ratio and is a valid ${fmt}`, async () => {
        const { res, body, meta, format } = await img(`/images/${name}?w=320&format=${fmt}`);
        assert.equal(format, fmt);
        assert.equal(meta.width, 320);
        assert.ok(Math.abs(meta.height - (320 * h) / w) <= 1, `height ${meta.height}`);
        const cl = res.headers.get("content-length"); // dropped when Next streams the response
        if (cl) assert.equal(Number(cl), body.length);
        assert.equal(Number(res.headers.get("x-image-width")), 320);
      });
    }
  }

  test("large 5000px JPEG → 1920w AVIF", async () => {
    const { meta, format, body } = await img(`/images/landscape-large.jpg?w=1920&format=avif`);
    assert.equal(format, "avif");
    assert.deepEqual([meta.width, meta.height], [1920, 1280]);
    assert.ok(body.length < (await fs.stat(path.join(SAMPLES, "landscape-large.jpg"))).size / 5);
  });

  test("transparency preserved in PNG/WebP/AVIF and flattened to white in JPEG", async () => {
    for (const fmt of ["png", "webp", "avif"]) {
      const { body, meta } = await img(`/images/badge-alpha.png?w=400&format=${fmt}`);
      assert.equal(meta.hasAlpha, true, `${fmt} lost alpha`);
      assert.equal((await pixel(body, 0, 0)).a, 0, `${fmt} corner should be transparent`);
    }
    const { body, meta } = await img(`/images/badge-alpha.png?w=400&format=jpeg`);
    assert.equal(meta.hasAlpha, false);
    const p = await pixel(body, 0, 0);
    assert.ok(p.r > 245 && p.g > 245 && p.b > 245, `corner should be white, got ${JSON.stringify(p)}`);
  });

  test("fit modes produce the documented geometry", async () => {
    const L = "/images/landscape-large.jpg?w=400&h=400&format=png&fit=";
    assert.deepEqual(await dims(L + "crop"), [400, 400]);
    const [cw, ch] = await dims(L + "contain");
    assert.ok(cw === 400 && Math.abs(ch - (400 * 3333) / 5000) <= 1, `contain ${cw}x${ch}`);
    assert.deepEqual(await dims(L + "cover"), [600, 400]);
    const fill = await img(L + "fill");
    assert.deepEqual([fill.meta.width, fill.meta.height], [400, 400]);
    assert.equal((await pixel(fill.body, 200, 2)).a, 0, "letterbox padding should be transparent");
    assert.equal((await pixel(fill.body, 200, 200)).a, 255);
    for (const crop of ["entropy", "attention"]) {
      assert.deepEqual(await dims(`/images/portrait.jpg?w=300&h=200&fit=crop&crop=${crop}`), [300, 200]);
    }
  });

  test("rect extracts the exact region before resizing", async () => {
    assert.deepEqual(await dims("/images/landscape-large.jpg?rect=100,200,1000,500&format=png"), [1000, 500]);
    assert.deepEqual(await dims("/images/landscape-large.jpg?rect=100,200,1000,500&w=500"), [500, 250]);
    const { res } = await get("/images/portrait.jpg?rect=1500,0,200,200");
    assert.equal(res.status, 400);
  });

  test("never upscales", async () => {
    const { res, meta } = await img("/images/portrait.jpg?w=4000");
    assert.equal(meta.width, 1600);
    assert.equal(res.headers.get("x-upscale-prevented"), "1");
    assert.deepEqual(await dims("/images/portrait.jpg?w=4000&h=4000&fit=crop"), [1600, 1600]);
  });

  test("quality parameter changes output size monotonically", async () => {
    for (const fmt of ["jpeg", "webp", "avif"]) {
      const sizes = [];
      for (const q of [30, 60, 90]) sizes.push((await get(`/images/city.webp?w=800&format=${fmt}&q=${q}`)).body.length);
      assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2], `${fmt}: ${sizes}`);
      const { res } = await get(`/images/city.webp?w=800&format=${fmt}&q=42`);
      assert.equal(res.headers.get("x-image-quality"), "42");
    }
  });

  test("auto=format negotiates from Accept and sets Vary", async () => {
    const u = "/images/portrait.jpg?w=200&auto=format";
    assert.equal((await img(u, { Accept: AVIF_ACCEPT })).format, "avif");
    assert.equal((await img(u, { Accept: "image/webp,*/*" })).format, "webp");
    const plain = await img(u, { Accept: "image/jpeg" });
    assert.equal(plain.format, "jpeg");
    assert.match(plain.res.headers.get("vary"), /(^|,\s*)Accept(,|$)/i);
    assert.equal((await img("/images/badge-alpha.png?w=200&auto=format", { Accept: "*/*" })).format, "png");
  });

  test("compression statistics are accurate", async () => {
    const disk = (await fs.stat(path.join(SAMPLES, "landscape-large.jpg"))).size;
    const { res, body } = await get("/images/landscape-large.jpg?w=1024&format=webp&auto=compress");
    assert.equal(Number(res.headers.get("x-original-bytes")), disk);
    const cl = res.headers.get("content-length");
    if (cl) assert.equal(Number(cl), body.length);
    const reduction = ((disk - body.length) / disk) * 100;
    assert.ok(reduction > 80 && reduction < 100, `reduction ${reduction}`);
  });

  test("invalid / malicious parameters are rejected", async () => {
    const bad = [
      "/images/portrait.jpg?w=0",
      "/images/portrait.jpg?w=abc",
      "/images/portrait.jpg?w=5000",
      "/images/portrait.jpg?q=101",
      "/images/portrait.jpg?fit=stretch",
      "/images/portrait.jpg?format=gif",
      "/images/portrait.jpg?w=10&w=20",
      "/images/portrait.jpg?foo=1",
      "/images/portrait.jpg?rect=1,2,3",
      "/images/portrait.jpg?fit=crop&w=100",
      "/images/portrait.jpg?bg=red",
      "/images/..%2Fpackage.json",
      "/images/%2Fetc%2Fpasswd",
      "/images/portrait.svg",
      "/images/Portrait.JPG",
    ];
    for (const u of bad) {
      const { res } = await get(u);
      assert.equal(res.status, 400, `${u} → ${res.status}`);
    }
    assert.equal((await get("/images/does-not-exist.jpg")).res.status, 404);
    assert.equal((await get("/variants/..%2F..%2Fsamples/portrait.jpg")).res.status, 400);
  });
});

async function dims(u) {
  const { meta } = await img(u);
  return [meta.width, meta.height];
}

describe("uploads", () => {
  test("accepts a valid PNG with alpha (content-sniffed, extension ignored)", async () => {
    const png = await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } })
      .png()
      .toBuffer();
    const { res, json } = await upload(png, "zz-lab-test-misnamed.jpg", "image/jpeg");
    assert.equal(res.status, 201, JSON.stringify(json));
    assert.match(json.name, /^zz-lab-test-misnamed(-\d+)?\.png$/);
    assert.equal(json.isUpload, true);
    const onDisk = await fs.readFile(path.join(UPLOADS, json.name));
    assert.ok(onDisk.equals(png), "file in uploads/ should be the exact uploaded bytes");
    assert.deepEqual([json.width, json.height, json.format, json.hasAlpha, json.bytes], [300, 200, "png", true, png.length]);
    const { body } = await get(`/images/${json.name}`);
    assert.ok(body.equals(png));
    const t = await img(`/images/${json.name}?w=150&format=webp`);
    assert.deepEqual([t.meta.width, t.meta.height, t.meta.hasAlpha], [150, 100, true]);
  });

  test("accepts portrait JPEG, WebP and AVIF uploads", async () => {
    for (const [fmt, ext] of [["jpeg", "jpg"], ["webp", "webp"], ["avif", "avif"]]) {
      const buf = await sharp(path.join(SAMPLES, "portrait.jpg")).resize(200).toFormat(fmt).toBuffer();
      const { res, json } = await upload(buf, `zz-lab-test-x.${ext}`);
      assert.equal(res.status, 201, `${fmt}: ${JSON.stringify(json)}`);
      assert.equal(json.format, fmt);
      assert.deepEqual([json.width, json.height], [200, 300]);
      assert.ok(json.name.endsWith(`.${ext}`));
    }
  });

  test("keeps a readable file name, never overwrites, and lists uploads", async () => {
    const buf = await sharp(path.join(SAMPLES, "city.webp")).resize(240).jpeg().toBuffer();
    const a = await upload(buf, "ZZ Lab Test Şəkil (1).JPG");
    const b = await upload(buf, "ZZ Lab Test Şəkil (1).JPG");
    assert.equal(a.res.status, 201);
    assert.match(a.json.name, /^zz-lab-test-sekil-1(-\d+)?\.jpg$/);
    assert.notEqual(a.json.name, b.json.name, "second upload must get a new name");
    assert.match(b.json.name, /^zz-lab-test-sekil-1-\d+\.jpg$/);
    const list = await (await fetch(`${BASE}/api/images`)).json();
    const names = list.uploads.map((u) => u.name);
    assert.ok(names.includes(a.json.name) && names.includes(b.json.name));
    assert.equal(names.indexOf(b.json.name) < names.indexOf(a.json.name), true, "newest first");
    // Any version is available by URL
    const v = await img(`/images/${b.json.name}?w=120&h=120&fit=crop&format=avif&q=60`);
    assert.deepEqual([v.format, v.meta.width, v.meta.height], ["avif", 120, 120]);
  });

  test("rejects unsupported, invalid and oversized files", async () => {
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).gif().toBuffer();
    const tiff = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).tiff().toBuffer();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    const text = Buffer.from("definitely not an image");
    const jpeg = await fs.readFile(path.join(SAMPLES, "portrait.jpg"));
    const truncated = jpeg.subarray(0, Math.floor(jpeg.length / 3));
    for (const [label, buf, name] of [
      ["gif", gif, "a.gif"],
      ["tiff", tiff, "a.tiff"],
      ["svg", svg, "a.svg"],
      ["text", text, "a.jpg"],
      ["truncated jpeg", truncated, "a.jpg"],
      ["empty", Buffer.alloc(0), "a.jpg"],
    ]) {
      const { res, json } = await upload(buf, name);
      assert.ok([400, 415].includes(res.status), `${label} → ${res.status} ${JSON.stringify(json)}`);
      assert.ok(json.error, `${label} should explain the error`);
    }
    const huge = Buffer.alloc(21 * 1024 * 1024, 1);
    assert.equal((await upload(huge, "big.jpg")).res.status, 413);
    const raw = await fetch(`${BASE}/api/upload`, { method: "POST", body: jpeg, headers: { "content-type": "image/jpeg" } });
    assert.equal(raw.status, 415);
  });
});

describe("B · next/image optimizer", () => {
  test("serves AVIF/WebP at configured widths for every sample", async () => {
    for (const name of Object.keys(SAMPLE_DIMS)) {
      const u = `/_next/image?url=${encodeURIComponent(`/images/${name}`)}&w=640&q=75`;
      const avif = await img(u, { Accept: AVIF_ACCEPT });
      assert.equal(avif.format, "avif", name);
      assert.equal(avif.meta.width, 640);
      assert.equal((await img(u, { Accept: "image/webp,*/*" })).format, "webp");
    }
  });

  test("refuses to re-optimize transformed URLs (no double optimization)", async () => {
    const u = `/_next/image?url=${encodeURIComponent("/images/portrait.jpg?w=100")}&w=640&q=75`;
    assert.equal((await get(u)).res.status, 400);
    const offList = `/_next/image?url=${encodeURIComponent("/images/portrait.jpg")}&w=641&q=75`;
    assert.equal((await get(offList)).res.status, 400);
  });
});

describe("C · Sharp benchmark + responsive variants", () => {
  test("generates valid variants with accurate metrics", { timeout: 180_000 }, async () => {
    const res = await fetch(`${BASE}/api/benchmark`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "portrait.jpg", quality: { jpeg: 75, webp: 75, avif: 50 }, compress: false, refWidth: 640 }),
    });
    assert.equal(res.status, 200);
    const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(events.at(-1).type, "done", JSON.stringify(events.at(-1)));
    const rows = events.filter((e) => e.type === "row").map((e) => e.row);
    const original = rows.find((r) => r.strategy === "original");
    assert.equal(original.bytes, (await fs.stat(path.join(SAMPLES, "portrait.jpg"))).size);

    const variants = rows.filter((r) => r.strategy === "sharp-variant");
    // portrait is 1600px wide → 1920 is skipped, the other 7 widths × 3 formats are generated
    assert.equal(variants.length, 7 * 3);
    assert.ok(events.some((e) => e.type === "skip" && /1920/.test(e.message)));
    for (const r of variants) {
      const { body, meta, format } = await img(r.url);
      assert.equal(body.length, r.bytes, `${r.id} size mismatch`);
      assert.equal(format, r.format);
      assert.deepEqual([meta.width, meta.height], [r.width, r.height]);
      assert.equal(r.width, Number(r.id.split("-")[1]));
      assert.ok(Math.abs(r.height - (r.width * 1.5)) <= 1);
      assert.ok(r.ms > 0 && r.psnr > 25, `${r.id} psnr ${r.psnr}`);
    }
    for (const r of rows.filter((r) => r.strategy === "next")) {
      const { body } = await get(r.url);
      assert.equal(body.length, r.bytes);
      assert.equal(r.width, 640);
    }
    const manifest = events.at(-1).manifest;
    assert.equal(manifest.variants.length, 21);
  });

  test("responsive frames emit srcset + sizes for both strategies", async () => {
    const next = await (await fetch(`${BASE}/frame?src=portrait.jpg&mode=next&id=mobile`)).text();
    assert.match(next, /sizes="\(max-width: 1056px\) calc\(100vw - 32px\), 992px"/);
    for (const w of [320, 640, 1024, 1920]) assert.match(next, new RegExp(`w=${w}&amp;q=75 ${w}w`));
    assert.match(next, /fetchPriority="high"|fetchpriority="high"/);
    const pic = await (await fetch(`${BASE}/frame?src=portrait.jpg&mode=picture&id=mobile`)).text();
    assert.match(pic, /<source type="image\/avif" srcSet="[^"]*avif-320\.avif\?v=\d+ 320w/);
    assert.match(pic, /<source type="image\/webp"/);
  });
});
