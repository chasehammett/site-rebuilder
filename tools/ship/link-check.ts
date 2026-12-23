// Fail the build on broken internal links, like Hugo's ref/relref errors.
// Works on built HTML files, with no browser and no network.

/** Same-site URLs referenced by a page: links, scripts, styles, images, srcset entries. */
export function extractLinks(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/\s(?:href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi)) out.add(m[2] ?? m[3]);
  for (const m of html.matchAll(/\ssrcset\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    for (const part of (m[2] ?? m[3]).split(",")) out.add(part.trim().split(/\s+/)[0]);
  }
  return [...out].filter((u) => u && !/^(#|mailto:|tel:|javascript:|data:|blob:|https?:|\/\/)/i.test(u));
}

/** Resolve a link found in `fromFile` (e.g. "about/index.html") to a site path without query or hash. */
export function resolveLink(fromFile: string, link: string): string {
  const base = `https://site.invalid/${fromFile}`;
  return decodeURIComponent(new URL(link, base).pathname);
}

/** Does any output file answer this path (the file, its index.html, or a .html twin)? */
export function servedBy(path: string, files: Set<string>): boolean {
  const p = path.replace(/^\//, "");
  const dir = p.replace(/\/?$/, "/");
  return files.has(p) || files.has(`${dir}index.html`) || files.has(`${p}.html`) || (p === "" && files.has("index.html"));
}

/** Paths the host itself answers, so no build file serves them (Vercel's analytics and speed insights). */
const HOST_PATHS = /^\/_vercel\//;

export interface BrokenLink {
  file: string;
  link: string;
}

/** Every internal link in `pages` that no file or redirect serves. */
export function findBrokenLinks(pages: Map<string, string>, files: Set<string>, redirectSources: Set<string> = new Set()): BrokenLink[] {
  const broken: BrokenLink[] = [];
  for (const [file, html] of pages) {
    for (const link of extractLinks(html)) {
      const path = resolveLink(file, link);
      if (!servedBy(path, files) && !redirectSources.has(path) && !HOST_PATHS.test(path)) broken.push({ file, link });
    }
  }
  return broken;
}
