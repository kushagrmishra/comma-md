import {
  ConvertKitError,
  detectFormatFromBytes,
  type SourceFormat,
} from "@convertkit/shared";
import { readObjectRange } from "./s3";

const HEADER_PROBE_BYTES = 65_536;
const TAIL_PROBE_BYTES = 131_072;

/**
 * Validates magic bytes of an already-uploaded S3 object by reading only small
 * byte ranges (never buffering large files in API memory).
 */
export async function validateUploadedObjectMagic(
  key: string,
  totalSizeBytes: number,
  sanitizedFilename: string,
): Promise<SourceFormat> {
  if (totalSizeBytes <= 0) {
    throw new ConvertKitError("EMPTY_FILE", "Uploaded file is empty (0 bytes).", 400);
  }

  const headEnd = Math.min(totalSizeBytes - 1, HEADER_PROBE_BYTES - 1);
  const header = await readObjectRange(key, 0, headEnd);

  let detection = detectFormatFromBytes(header, {
    originalFilename: sanitizedFilename,
  });

  if (detection.reason === "NEEDS_ZIP_CENTRAL_DIR" && totalSizeBytes > HEADER_PROBE_BYTES) {
    const tailStart = Math.max(0, totalSizeBytes - TAIL_PROBE_BYTES);
    const tail = await readObjectRange(key, tailStart, totalSizeBytes - 1);
    detection = detectFormatFromBytes(header, {
      originalFilename: sanitizedFilename,
      tail,
    });
  }

  if (detection.detectedFormat) {
    return detection.detectedFormat;
  }

  switch (detection.reason) {
    case "MEDIA_NOT_ALLOWED":
      throw new ConvertKitError(
        "MEDIA_NOT_ALLOWED",
        detection.detail ??
          "Photo and video files are not accepted; upload working document files only.",
        415,
      );
    case "ENCRYPTED_OFFICE":
      throw new ConvertKitError(
        "ENCRYPTED_FILE",
        detection.detail ?? "Encrypted or legacy Office files are not supported.",
        422,
      );
    case "EXTENSION_MISMATCH":
      throw new ConvertKitError(
        "MAGIC_BYTE_MISMATCH",
        detection.detail ?? "File content does not match its file extension.",
        422,
      );
    case "UNSUPPORTED_ARCHIVE":
    case "INVALID_BINARY":
    case "UNRECOGNIZED":
    case "NEEDS_ZIP_CENTRAL_DIR":
      throw new ConvertKitError(
        "UNSUPPORTED_FORMAT",
        detection.detail ?? "Unsupported or unrecognized file format.",
        415,
      );
    case "EMPTY_BUFFER":
      throw new ConvertKitError("EMPTY_FILE", "File is empty.", 400);
    case "MATCHED":
    default:
      throw new ConvertKitError(
        "UNSUPPORTED_FORMAT",
        detection.detail ?? "Unsupported or unrecognized file format.",
        415,
      );
  }
}
