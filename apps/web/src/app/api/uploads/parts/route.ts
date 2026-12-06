import type { NextRequest } from "next/server";
import {
  CommaMdError,
  MAX_FILE_SIZE_BYTES,
  MULTIPART_CHUNK_SIZE_BYTES,
  SignUploadPartsSchema,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { listAllUploadedParts, signUploadPartUrls } from "@/lib/s3";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`upload-parts:${identity.ipHash}`, 1);

    const body: unknown = await req.json();
    const parsed = SignUploadPartsSchema.parse(body);

    const file = await prisma.uploadedFile.findUnique({
      where: { id: parsed.fileId },
      include: { batch: true },
    });

    if (!file || file.batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Upload session not found.", 404);
    }
    if (file.status !== "INITIATED" || !file.uploadId) {
      throw new CommaMdError(
        "UPLOAD_INCOMPLETE",
        "Upload session is no longer active.",
        409,
      );
    }

    const maxParts = Math.ceil(MAX_FILE_SIZE_BYTES / MULTIPART_CHUNK_SIZE_BYTES);
    for (const partNum of parsed.partNumbers) {
      if (partNum > maxParts) {
        throw new CommaMdError(
          "FILE_TOO_LARGE",
          `Part number ${partNum} exceeds maximum 500 MB upload limit.`,
          400,
        );
      }
    }

    const [parts, uploadedParts] = await Promise.all([
      signUploadPartUrls(file.storageKey, file.uploadId, parsed.partNumbers),
      listAllUploadedParts(file.storageKey, file.uploadId),
    ]);

    return jsonOk(
      {
        fileId: file.id,
        parts,
        uploadedParts,
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "POST /api/uploads/parts");
  }
}
