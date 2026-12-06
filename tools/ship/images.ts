// Responsive images for a finished build, Hugo-style but measured instead of
// configured: open every built page at mobile and desktop, record how wide
// each image really renders and where, then generate WebP variants with
// Chromium's own encoder and add srcset/sizes/width/height/loading to the
// <img> tags. Encoded variants are cached by content hash in .cache/images,
// so a rebuild only encodes images that changed.

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { startStaticServer } from "../export/static-server.ts";
import { launch, newContext, openAndSettle, VIEWPORTS } from "../shared/browser.ts";
import { ROOT } from "../shared/research-paths.ts";
import { type FlightImage, rewriteFlight } from "./flight-payload.ts";
import { type ImgEnhancement, rewriteImgTags, rewritePreloadLinks } from "./img-tags.ts";
import { type Placement, planImage, RESIZABLE, targetWidths, variantName, variantWidths } from "./responsive.ts";

const CACHE = join(ROOT, ".cache", "images");
const QUALITY = 0.82;
const MEASURE_AT = VIEWPORTS.filter((v) => v.name === "mobile" || v.name === "desktop");

interface Seen {
  src: string; // attribute as written, used to find the tag again
  path: string; // resolved same-site path, e.g. /sites/a/hero.png
  width: number;
  top: number;
  area: number;
  naturalWidth: number;
  naturalHeight: number;
  hasSrcset: boolean;
}

export interface ImageResult {
  path: string;
  originalBytes: number;
  variants: { width: number; bytes: number; file: string }[];
  skipped?: string;
}

export interface ImagesReport {
  pagesChanged: number;
  tagsChanged: number;
  images: ImageResult[];
  encoded: number; // variants encoded this run (the rest came from the cache)
  payloadsChanged: number; // Next.js client-navigation payloads updated
}

/** Every same-site raster image on the page, with its layout box. Self-contained: runs in the page. */
function measureImages(): Seen[] {
  const out: Seen[] = [];
  for (const img of [...document.images]) {
    const src = img.getAttribute("src");
    if (!src || src.startsWith("data:")) continue;
    const url = new URL(src, location.href);
    if (url.origin !== location.origin) continue;
    const rect = img.getBoundingClientRect();
    out.push({
      src,
      path: decodeURIComponent(url.pathname),
      width: rect.width,
      top: rect.top + scrollY,
      area: rect.width * rect.height,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      hasSrcset: img.hasAttribute("srcset") || img.parentElement?.tagName === "PICTURE",
    });
  }
  return out;
}

/** Resize and encode one image as WebP inside the page, halving in steps so large downscales stay sharp. */
async function encodeInPage(page: Page, path: string, width: number, quality: number): Promise<Buffer> {
  const b64 = await page.evaluate(async ({ path, width, quality }) => {
    const img = new Image();
    img.src = path;
    await img.decode();
    const height = Math.round((img.naturalHeight / img.naturalWidth) * width);
    let source: CanvasImageSource = img;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    while (w / 2 >= width) {
      const step = document.createElement("canvas");
      step.width = Math.round(w / 2);
      step.height = Math.round(h / 2);
      const ctx = step.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, step.width, step.height);
      source = step;
      w = step.width;
      h = step.height;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
    if (!blob || blob.type !== "image/webp") throw new Error("This Chromium build cannot encode WebP");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, { path, width, quality });
  return Buffer.from(b64, "base64");
}

/**
 * @param htmlFiles pages to measure and rewrite, relative to dir
 * @param payloadFiles Next.js RSC payloads (.txt) to rewrite for client-side navigation
 */
export async function shipImages(dir: string, htmlFiles: string[], payloadFiles: string[] = [], log: (s: string) => void = () => undefined): Promise<ImagesReport> {
  const server = await startStaticServer({ roots: [dir], port: 0 });
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  const browser: Browser = await launch();
  const report: ImagesReport = { pagesChanged: 0, tagsChanged: 0, images: [], encoded: 0, payloadsChanged: 0 };
  try {
    // 1. Measure. placements[htmlFile][src] and every path's natural size.
    const placements = new Map<string, Map<string, Placement[]>>();
    const priority = new Map<string, string>(); // html file -> src of its largest first-screen image
    const natural = new Map<string, { w: number; h: number; skip?: string }>();
    for (const vp of MEASURE_AT) {
      const context = await newContext(browser, vp);
      const page = await context.newPage();
      for (const file of htmlFiles) {
        const route = "/" + file.replace(/index\.html$/, "");
        await openAndSettle(page, origin + route, vp);
        const seen = await page.evaluate(measureImages);
        const forPage = placements.get(file) ?? new Map<string, Placement[]>();
        placements.set(file, forPage);
        for (const s of seen) {
          if (s.hasSrcset) natural.set(s.path, { w: 0, h: 0, skip: "already responsive (srcset or <picture>)" });
          else if (!RESIZABLE.test(s.path)) natural.set(s.path, { w: 0, h: 0, skip: "not a raster image" });
          else if (!natural.has(s.path)) natural.set(s.path, { w: s.naturalWidth, h: s.naturalHeight });
          forPage.set(s.src, [...(forPage.get(s.src) ?? []), { viewportWidth: vp.width, viewportHeight: vp.height, renderedWidth: s.width, top: s.top }]);
        }
        if (vp.name === "desktop") {
          const hero = seen.filter((s) => s.top < vp.height && s.area > 0).sort((a, b) => b.area - a.area)[0];
          if (hero) priority.set(file, hero.src);
        }
      }
      await context.close();
    }

    // 2. Plan and encode variants per image file, across every page that uses it.
    // Widths are planned per page (each page has its own `sizes`) and then merged.
    const allPlacements = new Map<string, Placement[]>();
    const targets = new Map<string, number[]>();
    for (const [file, forPage] of placements) {
      for (const [src, list] of forPage) {
        const path = decodeURIComponent(new URL(src, `${origin}/${file}`).pathname);
        allPlacements.set(path, [...(allPlacements.get(path) ?? []), ...list]);
        targets.set(path, [...(targets.get(path) ?? []), ...targetWidths(list)]);
      }
    }
    await mkdir(CACHE, { recursive: true });
    const context = await newContext(browser, MEASURE_AT[1]);
    const page = await context.newPage();
    await page.goto(origin + "/");
    const srcsets = new Map<string, string>();
    for (const path of allPlacements.keys()) {
      const info = natural.get(path);
      const bytes = await readFile(join(dir, path)).catch(() => null);
      const result: ImageResult = { path, originalBytes: bytes?.length ?? 0, variants: [] };
      report.images.push(result);
      if (info?.skip) { result.skipped = info.skip; continue; }
      if (!bytes || !info?.w) { result.skipped = "file not found in the build or image failed to load"; continue; }
      const hash = createHash("sha256").update(bytes).digest("hex");
      for (const width of variantWidths(targets.get(path) ?? [], info.w)) {
        const name = variantName(path, hash, width);
        const cached = join(CACHE, `${hash.slice(0, 16)}-${width}-q${QUALITY}.webp`);
        let webp: Buffer | null = await readFile(cached).catch(() => null);
        if (!webp) {
          webp = await encodeInPage(page, path, width, QUALITY);
          await writeFile(cached, webp);
          report.encoded++;
        }
        // Never ship a variant that is heavier than the original at the same or smaller size.
        if (webp.length >= bytes.length) continue;
        await mkdir(join(dir, "_img"), { recursive: true });
        await writeFile(join(dir, "_img", name), webp);
        result.variants.push({ width, bytes: webp.length, file: `/_img/${name}` });
      }
      if (result.variants.length) srcsets.set(path, result.variants.map((v) => `${v.file} ${v.width}w`).join(", "));
      else result.skipped = "WebP was not smaller than the original";
      log(`  ${path}: ${result.variants.length ? result.variants.map((v) => v.width).join(", ") + "px" : result.skipped}`);
    }
    await context.close();

    // 3. Rewrite, page by page (sizes and lazy loading depend on the page's layout).
    const enhance = (file: string, src: string): ImgEnhancement | undefined => {
      const path = decodeURIComponent(new URL(src, `${origin}/${file}`).pathname);
      const info = natural.get(path);
      if (!info || info.skip) return undefined;
      const list = placements.get(file)?.get(src);
      if (!list) {
        // Not measured on this page (e.g. a payload for a route we did not open): site-wide sizes, no hints.
        const all = allPlacements.get(path);
        return srcsets.has(path) && all ? { srcset: srcsets.get(path), sizes: planImage(all, info.w).sizes } : undefined;
      }
      const plan = planImage(list, info.w);
      const isHero = priority.get(file) === src;
      return { srcset: srcsets.get(path), sizes: srcsets.has(path) ? plan.sizes : undefined, width: info.w, height: info.h, lazy: plan.lazy && !isHero, priority: isHero };
    };
    for (const file of htmlFiles) {
      const htmlPath = join(dir, file);
      const html = await readFile(htmlPath, "utf8");
      const tags = rewriteImgTags(html, (src) => enhance(file, src));
      const links = rewritePreloadLinks(tags.html, (href) => enhance(file, href));
      if (tags.changed || links.changed) {
        await writeFile(htmlPath, links.html);
        report.pagesChanged++;
        report.tagsChanged += tags.changed;
      }
    }
    for (const file of payloadFiles) {
      const dirOf = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
      const page = `${dirOf}index.html`;
      const text = await readFile(join(dir, file), "utf8");
      const out = rewriteFlight(text, (src): FlightImage | undefined => {
        const e = enhance(page, src);
        return e && { srcSet: e.srcset, sizes: e.sizes, width: e.width, height: e.height, lazy: e.lazy, priority: e.priority };
      });
      if (out.changed) {
        await writeFile(join(dir, file), out.text);
        report.payloadsChanged++;
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return report;
}
