// Keep old URLs working after a migration, like Hugo's `aliases`: every
// captured page whose path changed in the rebuild gets a permanent redirect.

export interface Redirect {
  from: string;
  to: string;
}

const norm = (path: string): string => path.replace(/\/index\.html?$/i, "/").replace(/\/+$/, "") || "/";

/** Redirects for pages whose source path differs from their rebuilt route, plus any extra ones, deduplicated. */
export function redirectsFor(pages: { url: string; route: string }[], extra: Redirect[] = []): Redirect[] {
  const out = new Map<string, string>();
  for (const p of pages) {
    const from = decodeURIComponent(new URL(p.url).pathname);
    if (norm(from) !== norm(p.route)) out.set(from, p.route);
  }
  for (const r of extra) if (norm(r.from) !== norm(r.to)) out.set(r.from, r.to);
  return [...out.entries()].map(([from, to]) => ({ from, to })).sort((a, b) => a.from.localeCompare(b.from));
}
