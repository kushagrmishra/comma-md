import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import {
  ConvertKitError,
  InitUploadSchema,
  MAX_BATCH_FILES,
  MULTIPART_CHUNK_SIZE_BYTES,
  RETENTION_HOURS,
  sanitizeFilename,
} from "@convertkit/shared";
import { prisma } from "@convertkit/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { logEvent } from "@/lib/logger";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { createMultipartUpload, signUploadPartUrls } from "@/lib/s3";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`upload-init:${identity.ipHash}`, 1);

    const body: unknown = await req.json();
    const parsed = InitUploadSchema.parse(body);

    const sanitizedName = sanitizeFilename(parsed.filename);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RETENTION_HOURS * 3600 * 1000);

    let batchId = parsed.batchId;
    if (batchId) {
      const existing = await prisma.batch.findUnique({
        where: { id: batchId },
        include: {
          _count: {
            select: {
              files: {
                where: { status: { notIn: ["REJECTED", "EXPIRED"] } },
              },
            },
          },
        },
      });
      if (!existing || existing.clientIdHash !== identity.clientIdHash) {
        throw new ConvertKitError("NOT_FOUND", "Batch not found.", 404);
      }
      if (existing._count.files >= MAX_BATCH_FILES) {
        throw new ConvertKitError(
          "BATCH_LIMIT_EXCEEDED",
          `A batch can contain at most ${MAX_BATCH_FILES} files.`,
          400,
          { maxFiles: MAX_BATCH_FILES },
        );
      }
    } else {
      const batch = await prisma.batch.create({
        data: {
          clientIdHash: identity.clientIdHash,
          ipHash: identity.ipHash,
          expiresAt,
        },
      });
      batchId = batch.id;
    }

    const fileId = crypto.randomUUID();
    const storageKey = `uploads/${batchId}/${fileId}/${sanitizedName}`;
    const uploadId = await createMultipartUpload(
      storageKey,
      "application/octet-stream",
    );

    const partSize = MULTIPART_CHUNK_SIZE_BYTES;
    const partCount = Math.max(1, Math.ceil(parsed.declaredSizeBytes / partSize));
    const partNumbers = Array.from({ length: partCount }, (_, idx) => idx + 1);
    const signedParts = await signUploadPartUrls(
      storageKey,
      uploadId,
      partNumbers,
    );

    await prisma.uploadedFile.create({
      data: {
        id: fileId,
        batchId,
        originalName: parsed.filename.slice(0, 512),
        sanitizedName,
        storageKey,
        uploadId,
        declaredSizeBytes: BigInt(parsed.declaredSizeBytes),
        status: "INITIATED",
        expiresAt,
      },
    });

    logEvent("info", "upload.initiated", {
      batchId,
      fileId,
      declaredSizeBytes: parsed.declaredSizeBytes,
      partCount,
    });

    return jsonOk(
      {
        batchId,
        fileId,
        uploadId,
        storageKey,
        sanitizedName,
        partSize,
        partCount,
        parts: signedParts,
        expiresAt: expiresAt.toISOString(),
      },
      201,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "POST /api/uploads/init");
  }
}
