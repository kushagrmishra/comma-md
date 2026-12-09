import type { NextRequest } from "next/server";
import {
  CompleteUploadSchema,
  CommaMdError,
  MAX_FILE_SIZE_BYTES,
  getAllowedTargets,
  getDefaultTargetForSource,
  getMimeTypeForFormat,
  isCommaMdError,
} from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { logEvent } from "@/lib/logger";
import { validateUploadedObjectMagic } from "@/lib/magic-s3";
import { consumeRateLimitToken } from "@/lib/rate-limit";
import { getPreflightQueue } from "@/lib/redis";
import {
  abortMultipartUpload,
  completeMultipartUpload,
  deleteS3Object,
  listAllUploadedParts,
} from "@/lib/s3";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const identity = resolveClientIdentity(req);
    await consumeRateLimitToken(`upload-complete:${identity.ipHash}`, 1);

    const body: unknown = await req.json();
    const parsed = CompleteUploadSchema.parse(body);

    const file = await prisma.uploadedFile.findUnique({
      where: { id: parsed.fileId },
      include: { batch: true },
    });

    if (!file || file.batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Upload record not found.", 404);
    }

    if (file.status === "UPLOADED" || file.status === "VALIDATED") {
      return jsonOk(
        {
          fileId: file.id,
          batchId: file.batchId,
          sanitizedName: file.sanitizedName,
          actualSizeBytes: Number(file.actualSizeBytes ?? file.declaredSizeBytes),
          detectedFormat: file.detectedFormat,
          mimeType: file.mimeType,
          status: file.status,
          isLikelyScanned: file.isLikelyScanned,
        },
        200,
        identity,
      );
    }

    if (file.status !== "INITIATED" || !file.uploadId) {
      throw new CommaMdError(
        "UPLOAD_INCOMPLETE",
        "Upload cannot be completed from its current state.",
        409,
      );
    }

    // Verify actual uploaded parts directly from S3 before completing
    const s3Parts = await listAllUploadedParts(file.storageKey, file.uploadId);
    const actualSizeBytes = s3Parts.reduce((acc, p) => acc + p.size, 0);

    if (actualSizeBytes <= 0 || s3Parts.length === 0) {
      await abortMultipartUpload(file.storageKey, file.uploadId).catch(() => {});
      await prisma.uploadedFile.update({
        where: { id: file.id },
        data: {
          status: "REJECTED",
          errorCode: "EMPTY_FILE",
          errorMessage: "Uploaded file contains 0 bytes.",
        },
      });
      throw new CommaMdError("EMPTY_FILE", "Uploaded file is empty.", 400);
    }

    if (actualSizeBytes > MAX_FILE_SIZE_BYTES) {
      await abortMultipartUpload(file.storageKey, file.uploadId).catch(() => {});
      await prisma.uploadedFile.update({
        where: { id: file.id },
        data: {
          status: "REJECTED",
          actualSizeBytes: BigInt(actualSizeBytes),
          errorCode: "FILE_TOO_LARGE",
          errorMessage: "Uploaded size exceeds the 500 MB limit.",
        },
      });
      throw new CommaMdError(
        "FILE_TOO_LARGE",
        "Uploaded size exceeds the 500 MB server limit.",
        413,
      );
    }

    await completeMultipartUpload(file.storageKey, file.uploadId, parsed.parts);

    // Stream only header/central-dir byte ranges to validate magic bytes
    let detectedFormat;
    try {
      detectedFormat = await validateUploadedObjectMagic(
        file.storageKey,
        actualSizeBytes,
        file.sanitizedName,
      );
    } catch (validationErr) {
      await deleteS3Object(file.storageKey).catch(() => {});
      const code = isCommaMdError(validationErr)
        ? validationErr.code
        : "UNSUPPORTED_FORMAT";
      const message =
        validationErr instanceof Error
          ? validationErr.message
          : "File failed magic-byte validation.";
      await prisma.uploadedFile.update({
        where: { id: file.id },
        data: {
          status: "REJECTED",
          actualSizeBytes: BigInt(actualSizeBytes),
          errorCode: code,
          errorMessage: message,
        },
      });
      throw validationErr;
    }

    const mimeType = getMimeTypeForFormat(detectedFormat);
    await prisma.uploadedFile.update({
      where: { id: file.id },
      data: {
        status: "UPLOADED",
        actualSizeBytes: BigInt(actualSizeBytes),
        detectedFormat,
        mimeType,
      },
    });

    // Trigger deep preflight inspection if BullMQ/Redis is configured; otherwise Postgres holds status="UPLOADED"
    const preflightQueue = getPreflightQueue();
    if (preflightQueue) {
      await preflightQueue
        .add(`preflight:${file.id}`, {
          fileId: file.id,
          batchId: file.batchId,
          storageKey: file.storageKey,
          detectedFormat,
        })
        .catch((queueErr) => {
          logEvent("warn", "upload.preflight_enqueue_failed", {
            fileId: file.id,
            error: queueErr instanceof Error ? queueErr.message : String(queueErr),
          });
        });
    }

    logEvent("info", "upload.completed", {
      batchId: file.batchId,
      fileId: file.id,
      detectedFormat,
      actualSizeBytes,
    });

    return jsonOk(
      {
        fileId: file.id,
        batchId: file.batchId,
        sanitizedName: file.sanitizedName,
        actualSizeBytes,
        detectedFormat,
        mimeType,
        status: "UPLOADED",
        isLikelyScanned: false,
        allowedTargets: getAllowedTargets(detectedFormat, false),
        allowedOcrTargets: getAllowedTargets(detectedFormat, true),
        defaultTarget: getDefaultTargetForSource(detectedFormat, false),
        expiresAt: file.expiresAt.toISOString(),
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "POST /api/uploads/complete");
  }
}
