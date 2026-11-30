import { Suspense } from "react";
import { cacheLife } from "next/cache";
import { Lab } from "@/components/lab";
import { UPLOAD_LIMIT_BYTES } from "@/lib/image/config";
import { listSamples } from "@/lib/image/storage";

async function getSamples() {
  "use cache";
  cacheLife("hours");
  return listSamples();
}

export default function Home() {
  return (
    <Suspense fallback={<p className="p-10 text-center text-sm text-muted">Loading lab…</p>}>
      <LabWithSamples />
    </Suspense>
  );
}

async function LabWithSamples() {
  const samples = await getSamples();
  return <Lab samples={samples} uploadLimit={UPLOAD_LIMIT_BYTES} />;
}
