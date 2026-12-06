import type { NextRequest } from "next/server";
import { AbortUploadSchema, ConvertKitError } from "@convertkit/shared";
import { prisma } from "@convertkit/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { abortMultipartUpload, deleteS3Object } from "@/lib/s3";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    const body: unknown = await req.json();
    const parsed = AbortUploadSchema.parse(body);

    const file = await prisma.uploadedFile.findUnique({
      where: { id: parsed.fileId },
      include: { batch: true },
    });

    if (!file || file.batch.clientIdHash !== identity.clientIdHash) {
      throw new ConvertKitError("NOT_FOUND", "File not found.", 404);
    }

    if (file.status === "INITIATED" && file.uploadId) {
      await abortMultipartUpload(file.storageKey, file.uploadId).catch(() => {});
    } else {
      await deleteS3Object(file.storageKey).catch(() => {});
    }

    await prisma.uploadedFile.delete({ where: { id: file.id } });

    return jsonOk({ aborted: true, fileId: file.id }, 200, identity);
  } catch (err) {
    return handleApiError(err, "POST /api/uploads/abort");
  }
}
