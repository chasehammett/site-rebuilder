// Pure: which pages one `audit` run covers when it is given several URLs.

/** Normalise one argument to an absolute URL (bare hosts get https). */
export function toAuditUrl(v: string): string {
  return new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).href;
}

/**
 * The first URL sets the site. Later URLs on the same origin are added once
 * each, in order; URLs on another origin are returned separately so the
 * caller can say they were skipped, since one audit covers one site.
 */
export function auditTargets(args: string[]): { urls: string[]; skipped: string[] } {
  if (args.length === 0) throw new Error("Usage: npm run audit -- <url> [more urls on the same site]");
  const first = toAuditUrl(args[0]);
  const origin = new URL(first).origin;
  const urls = [first];
  const skipped: string[] = [];
  for (const a of args.slice(1)) {
    const u = toAuditUrl(a);
    if (new URL(u).origin !== origin) skipped.push(u);
    else if (!urls.includes(u)) urls.push(u);
  }
  return { urls, skipped };
}
