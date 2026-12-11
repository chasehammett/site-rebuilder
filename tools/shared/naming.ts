// How sites, pages and downloaded files are named on disk.

import { createHash } from "node:crypto";

/** "Crème Brûlée Café" -> "Creme Brulee Cafe": strip accents so names stay ASCII without losing letters. */
export function ascii(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** "https://www.Example.com/about" -> "example-com" */
export function siteSlug(url: string): string {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  return host.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** "/" -> "home", "/services/websites/" -> "services-websites" */
export function pageSlug(url: string): string {
  const path = ascii(decodeURIComponent(new URL(url).pathname)).toLowerCase();
  const slug = path.replace(/\.(html?|php|aspx?)$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || "home";
}

/** The local route a source page is rebuilt at: same path, trailing slash. */
export function localRoute(url: string): string {
  const path = new URL(url).pathname.replace(/\/index\.html?$/, "/").replace(/\.(html?|php|aspx?)$/, "");
  return path.endsWith("/") ? path : `${path}/`;
}

/** PascalCase component name for a section, e.g. "s02 Good ideas" -> "S02GoodIdeas" */
export function sectionComponentName(sectionName: string): string {
  const words = ascii(sectionName).replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean).slice(0, 4);
  return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join("") || "Section";
}

/** "s02 Good ideas. Made real." -> "s02-good-ideas-made-real" */
export function fileSafe(s: string, max = 50): string {
  return ascii(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, max).replace(/-$/, "");
}

/**
 * Readable, collision-free local file name for an asset URL.
 * Keeps the URL's basename (so a builder can recognise "hero.jpg") and
 * replaces the extension with the sniffed one. On a name collision it
 * prefixes the parent folder ("desktop/frame-1.webp" -> "desktop-frame-1.webp"),
 * and only falls back to a short content hash if that collides too.
 */
export function assetFileName(url: string, format: string, hash: string, taken: Set<string>): string {
  const parts = new URL(url).pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  const clean = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const stem = clean((parts.pop() ?? "").replace(/\.[a-z0-9]{1,5}$/i, "")).slice(0, 60) || "asset";
  const parent = clean(parts.pop() ?? "").slice(0, 30);
  const candidates = [`${stem}.${format}`, ...(parent ? [`${parent}-${stem}.${format}`] : []), `${stem}-${hash.slice(0, 8)}.${format}`];
  const name = candidates.find((c) => !taken.has(c)) ?? `${stem}-${hash}.${format}`;
  taken.add(name);
  return name;
}

/** Longest file or folder name written to disk; Linux and macOS allow 255 bytes. */
export const MAX_NAME_BYTES = 150;

/**
 * Shorten an over-long file or folder name (tracking URLs can carry hundreds of
 * characters in one path segment): a readable start, a hash of the whole name,
 * and the original extension.
 */
export function fitName(name: string, max = MAX_NAME_BYTES): string {
  if (Buffer.byteLength(name) <= max) return name;
  const ext = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? "";
  const hash = createHash("sha1").update(name).digest("hex").slice(0, 12);
  return `${name.slice(0, 60)}-${hash}${ext}`;
}

/** fitName applied to every segment of a relative path. */
export const fitPath = (path: string): string => path.split("/").map((s) => fitName(s)).join("/");
