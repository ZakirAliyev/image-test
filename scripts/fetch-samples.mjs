// Downloads real photos (picsum.photos, Unsplash licence) and builds a transparent PNG with Sharp.
// Usage: npm run samples
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const dir = path.join(process.cwd(), "samples");
await fs.mkdir(dir, { recursive: true });

async function download(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Fallback when offline: a noisy gradient that still behaves somewhat like a photo. */
async function synthetic(width, height) {
  const noise = Buffer.alloc(width * height * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(Math.random() * 64);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1e3a5f"/><stop offset="0.5" stop-color="#d98c4a"/><stop offset="1" stop-color="#2f6b3a"/>
    </linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>
    <circle cx="${width * 0.7}" cy="${height * 0.35}" r="${height * 0.18}" fill="#f4e3b2"/></svg>`;
  return sharp(Buffer.from(svg))
    .composite([{ input: noise, raw: { width, height, channels: 3 }, blend: "overlay" }])
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function photo(id, w, h) {
  try {
    return await download(`https://picsum.photos/id/${id}/${w}/${h}.jpg`);
  } catch (err) {
    console.warn(`  download failed (${err.message}); using synthetic image`);
    return synthetic(w, h);
  }
}

const out = (name) => path.join(dir, name);

console.log("landscape-large.jpg (5000×3333 JPEG)…");
// Re-encode at q92 so the "large JPEG" is representative of a camera/export original.
await sharp(await photo(1018, 5000, 3333)).jpeg({ quality: 92 }).toFile(out("landscape-large.jpg"));

console.log("portrait.jpg (1600×2400 JPEG)…");
await sharp(await photo(1027, 1600, 2400)).jpeg({ quality: 90 }).toFile(out("portrait.jpg"));

console.log("city.webp (3000×2000 WebP)…");
await sharp(await photo(1031, 3000, 2000)).webp({ quality: 90 }).toFile(out("city.webp"));

console.log("badge-alpha.png (1600×1000 PNG with transparency)…");
const cut = await sharp(await photo(1043, 900, 900))
  .composite([{ input: Buffer.from('<svg width="900" height="900"><circle cx="450" cy="450" r="440"/></svg>'), blend: "dest-in" }])
  .png()
  .toBuffer();
const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000">
  <defs><linearGradient id="a" x1="0" x2="1"><stop offset="0" stop-color="#6366f1" stop-opacity="0.95"/><stop offset="1" stop-color="#06b6d4" stop-opacity="0.35"/></linearGradient></defs>
  <rect x="40" y="120" width="1520" height="760" rx="120" fill="url(#a)"/>
  <text x="1040" y="560" font-family="Helvetica, Arial, sans-serif" font-size="150" font-weight="700" fill="#ffffff" text-anchor="middle">ALPHA</text>
</svg>`;
await sharp(Buffer.from(badge))
  .composite([{ input: await sharp(cut).resize(640).toBuffer(), left: 140, top: 180 }])
  .png()
  .toFile(out("badge-alpha.png"));

for (const f of await fs.readdir(dir)) {
  const m = await sharp(out(f)).metadata();
  const { size } = await fs.stat(out(f));
  console.log(`  ${f.padEnd(22)} ${m.format.padEnd(5)} ${m.width}×${m.height}  ${(size / 1024).toFixed(0)} KB  alpha=${m.hasAlpha}`);
}
