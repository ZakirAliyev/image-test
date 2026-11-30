import { Suspense } from "react";
import Image from "next/image";
import { IMAGE_NAME_RE } from "@/lib/image/config";
import { readManifest } from "@/lib/image/benchmark";
import { describe } from "@/lib/image/storage";
import { FrameReporter } from "@/components/frame-reporter";

/**
 * Rendered inside the dashboard's 375/768/1440px iframes. The image spans the content column,
 * so `sizes` describes exactly that layout: full width minus 2×16px padding, capped at 992px.
 */
const SIZES = "(max-width: 1056px) calc(100vw - 32px), 992px";

export default function FramePage({ searchParams }: PageProps<"/frame">) {
  return (
    <Suspense fallback={null}>
      <Frame searchParams={searchParams} />
    </Suspense>
  );
}

async function Frame({ searchParams }: { searchParams: PageProps<"/frame">["searchParams"] }) {
  const sp = await searchParams;
  const name = typeof sp.src === "string" ? sp.src : "";
  const id = typeof sp.id === "string" && /^[a-z]{1,16}$/.test(sp.id) ? sp.id : "frame";
  const mode = sp.mode === "picture" ? "picture" : "next";
  if (!IMAGE_NAME_RE.test(name)) return <p className="p-4 text-sm">Invalid image.</p>;
  const info = await describe(name).catch(() => null);
  if (!info) return <p className="p-4 text-sm">Image not found.</p>;

  let body: React.ReactNode;
  if (mode === "next") {
    body = (
      <Image
        id="probe"
        src={`/images/${name}`}
        alt="Responsive test image"
        width={info.width}
        height={info.height}
        sizes={SIZES}
        quality={75}
        // This image is the frame's LCP element: load it immediately with high priority.
        loading="eager"
        fetchPriority="high"
        className="h-auto w-full rounded-lg"
      />
    );
  } else {
    const manifest = await readManifest(name);
    if (!manifest) {
      body = <p className="rounded-lg border border-border p-6 text-sm text-muted">Run the benchmark first — it generates the Sharp variants used by this &lt;picture&gt;.</p>;
    } else {
      const set = (fmt: string) =>
        manifest.variants
          .filter((v) => v.format === fmt)
          .map((v) => `${v.url} ${v.width}w`)
          .join(", ");
      const jpegs = manifest.variants.filter((v) => v.format === "jpeg");
      const fallback = jpegs.at(-1)!;
      body = (
        <picture>
          <source type="image/avif" srcSet={set("avif")} sizes={SIZES} />
          <source type="image/webp" srcSet={set("webp")} sizes={SIZES} />
          <img
            id="probe"
            src={fallback.url}
            srcSet={set("jpeg")}
            sizes={SIZES}
            alt="Responsive test image"
            width={fallback.width}
            height={fallback.height}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            className="h-auto w-full rounded-lg"
          />
        </picture>
      );
    }
  }

  return (
    <main className="mx-auto max-w-[1024px] space-y-3 p-4">
      <p className="font-mono text-xs text-muted">{mode === "next" ? "next/image" : "<picture> + Sharp variants"}</p>
      {body}
      <p className="text-sm text-muted">Body text below the image. The image reserves its space via width/height, so nothing shifts when it loads.</p>
      <FrameReporter id={id} />
    </main>
  );
}
