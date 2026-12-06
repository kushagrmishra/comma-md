import type { NextRequest } from "next/server";
import { ConvertKitError } from "@convertkit/shared";
import { prisma } from "@convertkit/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  try {
    const identity = resolveClientIdentity(req);
    const { batchId } = await context.params;

    const batch = await prisma.batch.findUnique({
      where: { id: batchId },
      include: {
        files: { orderBy: { createdAt: "asc" } },
        jobs: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!batch || batch.clientIdHash !== identity.clientIdHash) {
      throw new ConvertKitError("NOT_FOUND", "Batch not found.", 404);
    }

    const counts = {
      totalFiles: batch.files.length,
      queued: batch.jobs.filter((j) => j.status === "QUEUED").length,
      processing: batch.jobs.filter((j) => j.status === "PROCESSING").length,
      done: batch.jobs.filter((j) => j.status === "DONE").length,
      failed: batch.jobs.filter((j) => j.status === "FAILED").length,
    };

    return jsonOk(
      {
        batchId: batch.id,
        createdAt: batch.createdAt.toISOString(),
        expiresAt: batch.expiresAt.toISOString(),
        counts,
      },
      200,
      identity,
    );
  } catch (err) {
    return handleApiError(err, "GET /api/batches/[batchId]");
  }
}
