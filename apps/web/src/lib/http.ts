import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isConvertKitError } from "@convertkit/shared";
import { SESSION_COOKIE_NAME, type ClientIdentity } from "./client-identity";
import { logEvent } from "./logger";

export function jsonOk<T>(
  data: T,
  status = 200,
  identity?: ClientIdentity,
): NextResponse {
  const res = NextResponse.json(data, { status });
  if (identity?.sessionCookieValue) {
    res.cookies.set(SESSION_COOKIE_NAME, identity.sessionCookieValue, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
  }
  return res;
}

export function handleApiError(err: unknown, context?: string): NextResponse {
  if (isConvertKitError(err)) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      },
      { status: err.statusCode },
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: err.issues[0]?.message ?? "Invalid request payload.",
          details: { issues: err.issues },
        },
      },
      { status: 400 },
    );
  }

  logEvent("error", "api.unhandled_error", {
    context,
    message: err instanceof Error ? err.message : String(err),
  });

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
      },
    },
    { status: 500 },
  );
}
