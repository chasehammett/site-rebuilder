// `npm run mirror`: a working offline copy of a site. Saves the original HTML
// of each page and every file from the site's own server that loads while a
// visitor browses it (CSS, JS, images, fonts, data the scripts fetch), at the
// same paths. The site's own scripts run unchanged. Files from the site's CDNs
// (another domain serving its scripts, styles and fonts) are copied under
// /_ext/<host>/. Other third parties (analytics, embeds) stay remote and are
// listed in MIRROR.md.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { discoverPages } from "../capture/crawl.ts";
import { launch, newContext, openAndSettle, VIEWPORTS } from "../shared/browser.ts";
import { bullets, formatBytes, mdTable } from "../shared/markdown.ts";
import { siteSlug } from "../shared/naming.ts";
import { rel, sitePaths } from "../shared/research-paths.ts";
import { isFlightPayload, rewriteFlightChunks, rewriteHtmlWithFlight } from "./flight-text.ts";
import { cdnHosts, externalPath, isJsonp, isText, mirrorPath, rebaseRootRelative, rewriteHosts, rewriteOrigins, stripIntegrity } from "./mirror-paths.ts";

const MAX_BYTES = 100 * 1024 * 1024;

/** Apply a URL rewrite to a text file, keeping React Server Components streams intact (see flight-text.ts). */
export function rewriteFile(path: string, text: string, rewrite: (s: string) => string): string {
  if (/\.html?$/i.test(path)) return rewriteHtmlWithFlight(text, rewrite);
  if (/\.txt$/i.test(path) && isFlightPayload(text)) return rewriteFlightChunks([text], rewrite)[0];
  return rewrite(text);
}
/** Third-party response types worth keeping in case their host turns out to be the site's CDN. */
const STATIC = new Set(["script", "stylesheet", "font", "image", "media", "fetch", "xhr"]);
const MAX_THIRD_PARTY_TOTAL = 400 * 1024 * 1024;

interface Saved {
  url: string;
  path: string;
  bytes: number;
  type: string;
}

export async function mirrorSite(startUrl: string, o: { crawl: boolean; maxPages: number; site?: string }): Promise<{ dir: string; files: Saved[]; pages: string[] }> {
  const site = o.site ?? siteSlug(startUrl);
  const dir = sitePaths(site).mirrorDir;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  const files = new Map<string, Saved>();
  const remote = new Map<string, string>(); // third-party URL -> resource type
  const thirdParty = new Map<string, { body: Buffer; type: string; contentType: string }>();
  let thirdPartyBytes = 0;
  let cdns: string[] = [];
  // Video and audio arrive in byte ranges (HTTP 206): the browse only sees pieces, so these are downloaded whole afterwards.
  const wholeLater = new Map<string, string>(); // url -> resource type
  const dynamic = new Set<string>(); // non-GET requests
  const browser = await launch();
  let origin = new URL(startUrl).origin;
  const pages: string[] = [];

  const save = async (url: string, body: Buffer, type: string, contentType: string): Promise<void> => {
    const path = mirrorPath(url, origin, type === "document", contentType);
    if (!path || files.has(path) || body.length > MAX_BYTES) return;
    const out = isText(path, contentType) ? Buffer.from(rewriteFile(path, body.toString("utf8"), (t) => stripIntegrity(rewriteOrigins(t, origin)))) : body;
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), out);
    files.set(path, { url, path, bytes: out.length, type });
  };

  try {
    const urls = o.crawl ? await discoverPages(browser, startUrl, o.maxPages) : [startUrl];
    origin = new URL(urls[0]).origin;
    for (const url of urls) {
      // Every viewport, plus desktop and mobile at 2x, so responsive images,
      // mobile-only data and retina-only files are all included.
      const passes = [...VIEWPORTS.map((vp) => ({ vp, dpr: 1 })), ...VIEWPORTS.filter((v) => v.name === "desktop" || v.name === "mobile").map((vp) => ({ vp, dpr: 2 }))];
      for (const { vp, dpr } of passes) {
        const ctx = await newContext(browser, vp, dpr);
        const page = await ctx.newPage();
        const pending: Promise<void>[] = [];
        page.on("request", (req) => {
          if (req.method() !== "GET" && !req.url().startsWith("data:")) dynamic.add(`${req.method()} ${req.url()}`);
        });
        page.on("response", (res) => {
          const req = res.request();
          const u = res.url();
          if (u.startsWith("data:") || u.startsWith("blob:") || req.method() !== "GET" || res.status() >= 300) return;
          if (isJsonp(u)) {
            dynamic.add(`JSONP ${u.split("?")[0]}`); // generated per request; loads live
            return;
          }
          if (res.status() === 206 || req.resourceType() === "media") {
            wholeLater.set(u, req.resourceType());
            if (!mirrorPath(u, origin, false)) remote.set(u.split("?")[0], req.resourceType());
            return;
          }
          if (!mirrorPath(u, origin, false)) {
            remote.set(u.split("?")[0], req.resourceType());
            if (STATIC.has(req.resourceType()) && !thirdParty.has(u) && thirdPartyBytes < MAX_THIRD_PARTY_TOTAL) {
              const contentType = res.headers()["content-type"] ?? "";
              pending.push(res.body().then((body) => {
                if (body.length > MAX_BYTES || thirdParty.has(u)) return;
                thirdParty.set(u, { body, type: req.resourceType(), contentType });
                thirdPartyBytes += body.length;
              }, () => undefined));
            }
            return;
          }
          pending.push(res.body().then((b) => save(u, b, req.resourceType(), res.headers()["content-type"] ?? ""), () => undefined));
        });
        await openAndSettle(page, url, vp);
        // Scripts often fetch files only at particular scroll positions: walk the page in small steps.
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y <= height; y += Math.round(vp.height * 0.15)) {
          await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
          await page.waitForTimeout(120);
        }
        await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
        await Promise.allSettled(pending);
        await ctx.close();
      }
      pages.push(url);
      console.log(`  mirrored ${new URL(url).pathname}`);
    }

    // Files crawlers and browsers ask for directly.
    const ctx = await browser.newContext({ extraHTTPHeaders: { Referer: `${origin}/` } });
    for (const [url, type] of wholeLater) {
      const res = await ctx.request.get(url, { failOnStatusCode: false, timeout: 120_000 }).catch(() => null);
      if (!res?.ok()) continue;
      const body = await res.body();
      const contentType = res.headers()["content-type"] ?? "";
      if (mirrorPath(url, origin, false)) await save(url, body, type, contentType);
      else if (body.length <= MAX_BYTES) thirdParty.set(url, { body, type, contentType });
    }
    for (const extra of ["/robots.txt", "/sitemap.xml", "/favicon.ico", "/404.html"]) {
      const res = await ctx.request.get(origin + extra, { failOnStatusCode: false, timeout: 15_000 }).catch(() => null);
      if (res?.ok()) await save(origin + extra, await res.body(), "other", res.headers()["content-type"] ?? "");
    }
    await ctx.close();

    // The site's CDNs: copy their files under /_ext/<host>/ and point every reference there.
    cdns = cdnHosts([...thirdParty.entries()].map(([url, r]) => ({ url, type: r.type })), origin);
    const toLocal = (text: string): string => stripIntegrity(rewriteHosts(rewriteOrigins(text, origin), cdns));
    for (const [url, r] of thirdParty) {
      if (!cdns.includes(new URL(url).hostname)) continue;
      const path = externalPath(url, r.contentType);
      if (!path || files.has(path)) continue;
      const host = new URL(url).hostname;
      const text = (t: string): string => rewriteFile(path, /\.css$/i.test(path) ? rebaseRootRelative(t, host) : t, toLocal);
      const out = isText(path, r.contentType) ? Buffer.from(text(r.body.toString("utf8"))) : r.body;
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), out);
      files.set(path, { url, path, bytes: out.length, type: `${r.type} (CDN)` });
      remote.delete(url.split("?")[0]);
    }
    if (cdns.length) {
      for (const f of files.values()) {
        if (f.path.startsWith("_ext/") || !isText(f.path)) continue;
        const before = await readFile(join(dir, f.path), "utf8");
        const after = rewriteFile(f.path, before, toLocal);
        if (after !== before) await writeFile(join(dir, f.path), after);
      }
    }
  } finally {
    await browser.close();
  }

  const list = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
  await writeFile(join(dir, "mirror.json"), JSON.stringify({ origin, pages, cdns, mirroredAt: new Date().toISOString() }, null, 2));
  await writeFile(join(dir, "MIRROR.md"), renderMirror(site, origin, pages, list, remote, dynamic, cdns));
  return { dir, files: list, pages };
}

function renderMirror(site: string, origin: string, pages: string[], files: Saved[], remote: Map<string, string>, dynamic: Set<string>, cdns: string[]): string {
  const total = files.reduce((n, f) => n + f.bytes, 0);
  const byType = new Map<string, { n: number; bytes: number }>();
  for (const f of files) {
    const t = byType.get(f.type) ?? { n: 0, bytes: 0 };
    t.n++; t.bytes += f.bytes;
    byType.set(f.type, t);
  }
  return [
    `# Mirror: ${origin}`, "",
    `Working offline copy made ${new Date().toISOString()} by \`npm run mirror\`. Original HTML, CSS and JavaScript at their original paths. Links to ${origin} (and to the site's CDNs) point at \`__MIRROR_ORIGIN__\`, which \`mirror-serve\` replaces with its own address, so serve it with \`npm run mirror-serve -- ${site}\` rather than another static server. Add \`--fill\` to fetch any file still missing from ${origin} on first request and keep it.`, "",
    "Only mirror sites you own or have permission to copy.", "",
    "## Pages", "", bullets(pages.map((p) => new URL(p).pathname)),
    "## Files", "", mdTable(["Type", "Files", "Size"], [...byType.entries()].map(([t, v]) => [t, v.n, formatBytes(v.bytes)])),
    `Total: ${files.length} files, ${formatBytes(total)}.`, "",
    ...(cdns.length ? ["## Copied from the site's CDNs", "", "These hosts served the site's own scripts, styles or fonts. Their files are under `_ext/<host>/` and every reference points there.", "", bullets(cdns)] : []),
    "## Still loaded from the internet", "", "Third-party files the pages use. They keep working online; offline, these features are missing.", "",
    mdTable(["Type", "URL"], [...remote.entries()].sort().map(([u, t]) => [t, u])),
    "## Will not work in the mirror", "", "Requests that send data to a server (forms, APIs, analytics beacons). A static copy has no server behind it.", "",
    bullets([...dynamic].sort()),
  ].join("\n");
}

/**
 * For mirror-serve --fill: fetch a path the mirror does not have from the
 * live site, save it (rewriting text like the mirror does) and return it.
 */
export async function fillFromOrigin(dir: string, path: string, search = ""): Promise<Buffer | { body: Buffer; type: string } | null> {
  const meta = JSON.parse(await readFile(join(dir, "mirror.json"), "utf8").catch(() => "{}")) as { origin?: string; cdns?: string[] };
  if (!meta.origin) return null;
  const siteOrigin = meta.origin;
  const cdns = meta.cdns ?? [];
  // /_ext/<host>/rest comes from that CDN; anything else from the site itself.
  const ext = /^\/_ext\/([^/]+)(\/.*)$/.exec(path);
  const source = ext && cdns.includes(ext[1]) ? `https://${ext[1]}${ext[2]}` : meta.origin + path;
  if (isJsonp(source + search)) {
    // Generated per request: pass it through live, never store it.
    const live = await fetch(source + search).catch(() => null);
    return live?.ok ? { body: Buffer.from(await live.arrayBuffer()), type: live.headers.get("content-type") ?? "text/javascript" } : null;
  }
  const res = await fetch(source).catch(() => null);
  if (!res?.ok) return null;
  const contentType = res.headers.get("content-type") ?? "";
  const target = ext ? externalPath(source, contentType) : mirrorPath(source, meta.origin, contentType.includes("text/html"), contentType);
  if (!target) return null;
  const raw = Buffer.from(await res.arrayBuffer());
  const rebased = (t: string): string => (ext && /\.css$/i.test(target) ? rebaseRootRelative(t, ext[1]) : t);
  const body = isText(target, contentType) ? Buffer.from(rewriteFile(target, rebased(raw.toString("utf8")), (t) => stripIntegrity(rewriteHosts(rewriteOrigins(t, siteOrigin), cdns)))) : raw;
  await mkdir(dirname(join(dir, target)), { recursive: true });
  await writeFile(join(dir, target), body);
  console.log(`  filled ${path} from ${new URL(source).origin}`);
  return body;
}

export const mirrorSummary = (r: { dir: string; files: Saved[]; pages: string[] }): string =>
  `Mirrored ${r.pages.length} page(s), ${r.files.length} files (${formatBytes(r.files.reduce((n, f) => n + f.bytes, 0))}) into ${rel(r.dir)}/. See MIRROR.md.`;
