import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { getEnv } from "./env";

export const SESSION_COOKIE_NAME = "comma_md_client_id";

export interface ClientIdentity {
  readonly clientIdHash: string;
  readonly ipHash: string;
  readonly sessionCookieValue?: string;
}

function hmacSha256(value: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

export function extractClientIp(req: NextRequest): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "127.0.0.1";
}

export function resolveClientIdentity(req: NextRequest): ClientIdentity {
  const env = getEnv();
  const ip = extractClientIp(req);
  const ipHash = hmacSha256(`ip:${ip}`, env.CLIENT_SESSION_SECRET);

  const existingCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (existingCookie && /^[a-f0-9-]{36}$/i.test(existingCookie)) {
    return {
      clientIdHash: hmacSha256(`sess:${existingCookie}`, env.CLIENT_SESSION_SECRET),
      ipHash,
    };
  }

  const freshId = crypto.randomUUID();
  return {
    clientIdHash: hmacSha256(`sess:${freshId}`, env.CLIENT_SESSION_SECRET),
    ipHash,
    sessionCookieValue: freshId,
  };
}
