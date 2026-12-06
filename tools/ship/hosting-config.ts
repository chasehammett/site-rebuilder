// Deploy settings the audit asks for, written as files the host reads:
// security headers, long caching for fingerprinted files, and redirects.
// Formats: vercel.json (Vercel), _headers/_redirects (Netlify, Cloudflare
// Pages), and HTML redirect stubs that work on any static host.

import type { Redirect } from "./redirects.ts";

export const SECURITY_HEADERS: [string, string][] = [
  ["Strict-Transport-Security", "max-age=63072000; includeSubDomains"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["X-Frame-Options", "DENY"],
  // A safe subset of CSP: blocks framing, plugins and <base> hijacking without breaking scripts or styles.
  ["Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
];

const IMMUTABLE = "public, max-age=31536000, immutable";

/** Path prefixes whose files have content hashes in their names, so they can be cached forever. */
export const FINGERPRINTED = ["/_next/static/", "/_img/", "/assets/"];

export function renderVercelJson(redirects: Redirect[]): string {
  return JSON.stringify({
    redirects: redirects.map((r) => ({ source: r.from, destination: r.to, permanent: true })),
    headers: [
      { source: "/(.*)", headers: SECURITY_HEADERS.map(([key, value]) => ({ key, value })) },
      ...FINGERPRINTED.map((p) => ({ source: `${p}(.*)`, headers: [{ key: "Cache-Control", value: IMMUTABLE }] })),
    ],
  }, null, 2) + "\n";
}

export function renderHeadersFile(): string {
  const lines = ["/*", ...SECURITY_HEADERS.map(([k, v]) => `  ${k}: ${v}`)];
  for (const p of FINGERPRINTED) lines.push(`${p}*`, `  Cache-Control: ${IMMUTABLE}`);
  return lines.join("\n") + "\n";
}

export function renderRedirectsFile(redirects: Redirect[]): string {
  return redirects.map((r) => `${r.from} ${r.to} 301`).join("\n") + (redirects.length ? "\n" : "");
}

/** A tiny page at the old URL that sends visitors and crawlers to the new one. */
export function redirectStub(to: string): string {
  const t = to.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Moved</title><link rel="canonical" href="${t}"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${t}"></head><body><p>This page moved to <a href="${t}">${t}</a>.</p></body></html>\n`;
}

/** Where to write a stub for an old path: /about.php -> about.php, /team -> team/index.html */
export function stubPath(from: string): string {
  const p = from.replace(/^\/+/, "");
  if (/\.[a-z0-9]{1,6}$/i.test(p)) return p;
  return `${p.replace(/\/+$/, "")}/index.html`;
}

/** Read a _headers file back: [path pattern, headers] in file order. Used by the preview server. */
export function parseHeadersFile(text: string): { pattern: string; headers: [string, string][] }[] {
  const rules: { pattern: string; headers: [string, string][] }[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: [] });
    else if (rules.length) {
      const i = line.indexOf(":");
      if (i > 0) rules[rules.length - 1].headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}

/** Does a _headers pattern ("/*", "/_img/*", "/about/") match a path? */
export function headerPatternMatches(pattern: string, path: string): boolean {
  if (pattern.endsWith("*")) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}

/** Read a _redirects file back into redirects with their status codes. */
export function parseRedirectsFile(text: string): (Redirect & { status: number })[] {
  return text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).flatMap((l) => {
    const [from, to, status] = l.split(/\s+/);
    return from && to ? [{ from, to, status: Number(status) || 301 }] : [];
  });
}
