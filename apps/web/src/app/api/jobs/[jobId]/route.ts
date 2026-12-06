import type { NextRequest } from "next/server";
import { CommaMdError } from "@comma-md/shared";
import { prisma } from "@comma-md/db";
import { resolveClientIdentity } from "@/lib/client-identity";
import { handleApiError, jsonOk } from "@/lib/http";
import { deleteS3Object } from "@/lib/s3";

export const runtime = "nodejs";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const identity = resolveClientIdentity(req);
    const { jobId } = await context.params;

    const job = await prisma.conversionJob.findUnique({
      where: { id: jobId },
      include: { batch: true },
    });

    if (!job || job.batch.clientIdHash !== identity.clientIdHash) {
      throw new CommaMdError("NOT_FOUND", "Job not found.", 404);
    }

    if (job.outputKey) {
      await deleteS3Object(job.outputKey).catch(() => {});
    }
    await prisma.conversionJob.delete({ where: { id: job.id } });

    return jsonOk({ deleted: true, jobId: job.id }, 200, identity);
  } catch (err) {
    return handleApiError(err, "DELETE /api/jobs/[jobId]");
  }
}
