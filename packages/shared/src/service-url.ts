/**
 * Resolves an endpoint path against a runtime service base URL (e.g. a Vercel
 * service binding or Docker hostname) while preserving any base path prefix.
 */
export function buildServiceUrl(baseUrl: string, routePath: string): string {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const normalizedPath = routePath.replace(/^\/+/, "");
  return new URL(normalizedPath, normalizedBase).toString();
}
