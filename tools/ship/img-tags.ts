// Rewrite <img> tags in built HTML, the way Hugo's image render hook does:
// add srcset, sizes, width/height (prevents layout shift), lazy loading for
// images below the first screen, and fetchpriority for the main image.
// Attributes the author already set are left alone.

export interface ImgEnhancement {
  srcset?: string;
  sizes?: string;
  width?: number;
  height?: number;
  lazy?: boolean;
  priority?: boolean;
}

const ATTR = /([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;

export function parseAttrs(tagBody: string): [string, string | null][] {
  const out: [string, string | null][] = [];
  for (const m of tagBody.matchAll(ATTR)) {
    const raw = m[2];
    out.push([m[1].toLowerCase(), raw === undefined ? null : raw.replace(/^["']|["']$/g, "")]);
  }
  return out;
}

const escapeAttr = (v: string): string => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** Enhance every <img> whose src `lookup` knows about. Returns the new HTML and how many tags changed. */
export function rewriteImgTags(html: string, lookup: (src: string) => ImgEnhancement | undefined): { html: string; changed: number } {
  let changed = 0;
  const out = html.replace(/<img\b([^>]*?)(\s*\/?)>/gi, (tag, body: string, close: string) => {
    const attrs = parseAttrs(body);
    const get = (name: string): string | null | undefined => attrs.find(([k]) => k === name)?.[1];
    const src = get("src");
    if (!src) return tag;
    const e = lookup(src);
    if (!e) return tag;
    const add: [string, string][] = [];
    const has = (name: string): boolean => attrs.some(([k]) => k === name);
    if (e.srcset && !has("srcset")) add.push(["srcset", e.srcset]);
    if (e.sizes && !has("sizes") && !has("srcset")) add.push(["sizes", e.sizes]);
    if (e.width && e.height && !has("width") && !has("height")) add.push(["width", String(e.width)], ["height", String(e.height)]);
    if (e.priority && !has("fetchpriority")) add.push(["fetchpriority", "high"]);
    else if (e.lazy && !has("loading")) add.push(["loading", "lazy"]);
    if (!has("decoding")) add.push(["decoding", "async"]);
    if (!add.length) return tag;
    changed++;
    return `<img${body}${add.map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join("")}${close}>`;
  });
  return { html: out, changed };
}

/**
 * Give image preloads (<link rel="preload" as="image" href>) the same srcset,
 * so the browser preloads the right size instead of the full original. Next and
 * React 19 write these for priority and above-the-fold images. The link is kept,
 * not removed: React looks for it by href and would otherwise preload again.
 */
export function rewritePreloadLinks(html: string, lookup: (href: string) => { srcset?: string; sizes?: string } | undefined): { html: string; changed: number } {
  let changed = 0;
  const out = html.replace(/<link\b([^>]*?)(\s*\/?)>/gi, (tag, body: string, close: string) => {
    const attrs = parseAttrs(body);
    const get = (name: string): string | null | undefined => attrs.find(([k]) => k === name)?.[1];
    if (get("rel")?.toLowerCase() !== "preload" || get("as")?.toLowerCase() !== "image" || get("imagesrcset") !== undefined) return tag;
    const href = get("href");
    const e = href ? lookup(href) : undefined;
    if (!e?.srcset) return tag;
    changed++;
    return `<link${body} imagesrcset="${escapeAttr(e.srcset)}"${e.sizes ? ` imagesizes="${escapeAttr(e.sizes)}"` : ""}${close}>`;
  });
  return { html: out, changed };
}
