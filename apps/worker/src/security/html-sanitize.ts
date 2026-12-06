/**
 * Strips active script execution vectors and external network resource references
 * from untrusted HTML before headless browser / Pandoc rendering.
 */
export function sanitizeHtmlForConversion(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "")
    .replace(/<embed\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(href|src|action)\s*=\s*(["'])\s*(?:javascript:|vbscript:|https?:\/\/)[^"']*\2/gi,
      '$1=$2#blocked$2',
    );
}
