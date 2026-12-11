// Collects every file a site's pages load (images, fonts, media, stylesheets),
// downloads anything referenced but not fetched, verifies each file by its
// bytes, and writes them to public/sites/<site>/ with readable names.
// One collector is shared by all pages of a capture, so files dedupe site-wide.

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, Page, Response } from "playwright";
import { coversBasicLatin, localFontCss, parseBreakpoints, parseFontFaces, type FontFace } from "../shared/css.ts";
import { formatBytes } from "../shared/markdown.ts";
import { assetFileName } from "../shared/naming.ts";
import { imageSize, sniffFormat, type AssetKind } from "../shared/sniff.ts";

const MAX_ASSET_BYTES = 60 * 1024 * 1024;
const COLLECT = new Set(["image", "font", "media", "stylesheet"]);
/** Script-initiated downloads are kept only when they are media (videos played from blob: URLs). */
const SCRIPTED = new Set(["fetch", "xhr"]);

export interface AssetRecord {
  url: string;
  publicPath: string; // e.g. /sites/example-com/images/hero.webp
  kind: AssetKind;
  format: string;
  bytes: number;
  width?: number;
  height?: number;
}

export interface Stylesheet {
  url: string; // stylesheet URL, or the page URL for inline <style>
  css: string;
}

interface Raw {
  url: string;
  body: Buffer;
  resourceType: string;
}

export class AssetCollector {
  private raw = new Map<string, Raw>();
  private pending: Promise<void>[] = [];
  private written = new Map<string, AssetRecord>();
  readonly problems: string[] = [];
  readonly inlineCss: Stylesheet[] = [];

  private readonly publicDir: string;
  private readonly publicUrl: string;

  constructor(publicDir: string, publicUrl: string) {
    this.publicDir = publicDir;
    this.publicUrl = publicUrl;
  }

  /** Record every successful image, font, media and stylesheet response of a page. */
  attach(page: Page): void {
    page.on("response", (res: Response) => {
      const type = res.request().resourceType();
      const url = res.url();
      const scriptedMedia = SCRIPTED.has(type) && /^(video|image)\//.test(res.headers()["content-type"] ?? "");
      if ((!COLLECT.has(type) && !scriptedMedia) || url.startsWith("data:") || res.status() !== 200 || this.raw.has(url)) return;
      this.raw.set(url, { url, body: Buffer.alloc(0), resourceType: type });
      this.pending.push(
        res.body().then(
          (body) => { if (body.length <= MAX_ASSET_BYTES) this.raw.set(url, { url, body, resourceType: type }); },
          () => undefined, // body unavailable (e.g. range request); fetched later if referenced
        ),
      );
    });
  }

  async settle(): Promise<void> {
    await Promise.allSettled(this.pending);
    this.pending = [];
  }

  stylesheets(): Stylesheet[] {
    const external = [...this.raw.values()].filter((r) => r.resourceType === "stylesheet" && r.body.length).map((r) => ({ url: r.url, css: r.body.toString("utf8") }));
    return [...external, ...this.inlineCss];
  }

  /** Downloaded files with their size and sniffed kind, for tracing blob: videos back to a URL. */
  downloads(): { url: string; bytes: number; kind: string }[] {
    return [...this.raw.values()].filter((r) => r.body.length).map((r) => ({ url: r.url, bytes: r.body.length, kind: sniffFormat(r.body).kind }));
  }

  /** @font-face rules (from all stylesheets) for the given families. */
  facesFor(families: string[]): FontFace[] {
    const used = new Set(families.map((f) => f.toLowerCase()));
    return this.stylesheets().flatMap((s) => parseFontFaces(s.css, s.url)).filter((f) => used.has(f.family.toLowerCase()));
  }

  /** Download referenced files the browser did not fetch in full: videos, posters, other-viewport images, unused font weights. */
  async fetchMissing(browser: Browser, urls: Iterable<string>, faces: FontFace[], referer?: string): Promise<void> {
    const wanted = new Set<string>();
    for (const u of urls) if (u && !u.startsWith("data:")) wanted.add(u);
    for (const f of faces) {
      if (!coversBasicLatin(f.unicodeRange)) continue;
      const src = f.srcs.find((s) => /woff2/i.test(s.format ?? s.url)) ?? f.srcs[0];
      if (src) wanted.add(src.url);
    }
    const todo = [...wanted].filter((u) => !this.raw.get(u)?.body.length);
    if (!todo.length) return;
    // Many CDNs (Apple's fonts, for one) refuse requests without the page as Referer.
    const ctx = await browser.newContext(referer ? { extraHTTPHeaders: { Referer: referer } } : {});
    for (const u of todo) {
      try {
        const res = await ctx.request.get(u, { timeout: 60_000 });
        const body = await res.body();
        if (res.ok() && body.length <= MAX_ASSET_BYTES) this.raw.set(u, { url: u, body, resourceType: this.raw.get(u)?.resourceType ?? "fetched" });
        else this.problems.push(`Could not download ${u} (HTTP ${res.status()}, ${formatBytes(body.length)})`);
      } catch (e) {
        this.problems.push(`Could not download ${u}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    await ctx.close();
  }

  /** Write every collected file once, verified by bytes. Returns the URL -> record map. */
  async writeAll(): Promise<Map<string, AssetRecord>> {
    const byHash = new Map<string, AssetRecord>();
    const taken = new Set<string>();
    for (const r of this.raw.values()) {
      if (this.written.has(r.url) || r.resourceType === "stylesheet") continue;
      if (!r.body.length) { this.problems.push(`Empty response for ${r.url}`); continue; }
      const sniffed = sniffFormat(r.body);
      if (sniffed.format === "html") { this.problems.push(`Got an HTML page instead of a file for ${r.url} (likely a 404 or bot wall)`); continue; }
      const size = sniffed.kind === "image" ? imageSize(r.body, sniffed.format) : null;
      if (size && size.width <= 2 && size.height <= 2) continue; // tracking pixel
      const hash = createHash("sha1").update(r.body).digest("hex");
      const dup = byHash.get(hash);
      if (dup) {
        this.written.set(r.url, { ...dup, url: r.url }); // same bytes, other URL: reuse the file
        continue;
      }
      const folder = sniffed.kind === "other" ? "files" : `${sniffed.kind}s`;
      const name = assetFileName(r.url, sniffed.format, hash, taken);
      await mkdir(join(this.publicDir, folder), { recursive: true });
      await writeFile(join(this.publicDir, folder, name), r.body);
      const rec: AssetRecord = { url: r.url, publicPath: `${this.publicUrl}/${folder}/${name}`, kind: sniffed.kind, format: sniffed.format, bytes: r.body.length, ...(size ?? {}) };
      byHash.set(hash, rec);
      this.written.set(r.url, rec);
    }
    return this.written;
  }

  /** Save the source stylesheets for reference (not shipped). */
  async saveStylesheets(dir: string): Promise<void> {
    await mkdir(dir, { recursive: true });
    let i = 0;
    for (const s of this.stylesheets()) {
      if (s.url === "" || !s.css.trim()) continue;
      await writeFile(join(dir, `${String(++i).padStart(2, "0")}-${new URL(s.url).hostname}.css`), `/* ${s.url} */\n${s.css}`);
    }
  }

  breakpoints(): { px: number; count: number }[] {
    return parseBreakpoints(this.stylesheets().map((s) => s.css).join("\n")).slice(0, 10);
  }

  keyframes(): string[] {
    return [...new Set(this.stylesheets().flatMap((s) => [...s.css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1])))];
  }
}

/** fonts.css body for the given faces, plus problems for faces whose files are missing. */
export function fontCssFor(faces: FontFace[], assets: Map<string, AssetRecord>): { css: string; missing: string[] } {
  const urlToPublic = new Map([...assets.values()].map((a) => [a.url, a.publicPath]));
  const missing = faces
    .filter((f) => coversBasicLatin(f.unicodeRange) && !f.srcs.some((s) => urlToPublic.has(s.url)))
    .map((f) => `Font "${f.family}" ${f.weight} ${f.style} is declared but its file was not captured (${f.srcs[0]?.url ?? "no src"})`);
  return { css: `/* Local @font-face rules for fonts this page renders. Paste into the site stylesheet. */\n\n${localFontCss(faces, urlToPublic)}`, missing };
}
