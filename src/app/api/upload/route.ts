import { UPLOAD_LIMIT_BYTES } from "@/lib/image/config";
import { errorResponse } from "@/lib/image/http";
import { ImageError, saveUpload } from "@/lib/image/storage";

export async function POST(req: Request) {
  try {
    const declared = Number(req.headers.get("content-length") ?? "0");
    const tooBig = new ImageError(`File exceeds the ${UPLOAD_LIMIT_BYTES / 1024 / 1024} MB limit`, 413);
    if (declared > UPLOAD_LIMIT_BYTES + 64 * 1024) throw tooBig;
    if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      throw new ImageError("Expected multipart/form-data with a 'file' field", 415);
    }
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ImageError("Missing 'file' field", 400);
    if (file.size > UPLOAD_LIMIT_BYTES) throw tooBig;
    const info = await saveUpload(Buffer.from(await file.arrayBuffer()), file.name);
    return Response.json(info, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
