// `npm run ship`: finish a build for production, the parts Hugo does at build
// time. Works on a finished build folder (out/ or dist/html/) and changes only
// that folder:
//   1. responsive images (images.ts), in the HTML and in Next's navigation payloads
//   2. redirects from the source site's old URLs, with fallback pages
//   3. hosting files: security headers, caching, redirects
//   4. robots.txt and sitemap.xml, if the build has none (needs --origin)
//   5. with --forms and --analytics, working forms and visitor counting (site-services.ts)
//   6. a broken-internal-link check that fails the run

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { ROOT } from "../shared/research-paths.ts";
import { renderRobots, renderSitemap } from "../export/seo-render.ts";
import { readSiteIndex } from "../shared/site-index.ts";
import { redirectStub, renderHeadersFile, renderRedirectsFile, renderVercelJson, stubPath } from "./hosting-config.ts";
import { shipImages } from "./images.ts";
import { findBrokenLinks } from "./link-check.ts";
import { type Redirect, redirectsFor } from "./redirects.ts";
import type { ShipReport } from "./ship-report.ts";
import { type Analytics, analyticsTag, findForms, FORMS_FILE, FORMS_SCRIPT, type FormsProvider, formsScript, formsTag, netlifyFormsPage, putInHead } from "./site-services.ts";

export interface ShipOptions {
  dir: string; // absolute build folder
  sourceDir?: string; // where a user-written _headers/vercel.json would come from (public/ or html/)
  site?: string; // research/<site> for redirects and the sitemap
  origin?: string; // production origin, for robots.txt and sitemap.xml
  images: boolean;
  forms?: FormsProvider;
  analytics?: Analytics;
  log?: (s: string) => void;
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(p, base)));
    else out.push(relative(base, p).split(sep).join("/"));
  }
  return out;
}

const isRedirectPage = (html: string): boolean => /<meta[^>]+http-equiv=["']?refresh/i.test(html);

export async function shipSite(opts: ShipOptions): Promise<ShipReport> {
  const { dir, log = () => undefined } = opts;
  if (!(await stat(dir).catch(() => null))?.isDirectory()) throw new Error(`No build at ${relative(ROOT, dir) || dir}. Build first (npm run build or npm run export:html).`);
  const report: ShipReport = { dir: relative(ROOT, dir) || dir, images: null, redirects: [], hostingFiles: [], stubs: [], seoFiles: [], services: null, broken: [] };

  const htmlFiles: string[] = [];
  const all = await listFiles(dir);
  const payloads = all.filter((f) => f.endsWith(".txt") && !f.startsWith("_next/") && f !== "robots.txt" && !f.startsWith("sites/"));
  for (const f of all.filter((f) => f.endsWith(".html") && f !== FORMS_FILE)) {
    if (!isRedirectPage(await readFile(join(dir, f), "utf8"))) htmlFiles.push(f);
  }

  if (opts.images) {
    log(`Images: measuring ${htmlFiles.length} page(s) at mobile and desktop`);
    report.images = await shipImages(dir, htmlFiles, payloads, log);
  }

  if (opts.forms || opts.analytics) report.services = await addServices(dir, htmlFiles, opts.forms, opts.analytics);

  if (opts.site) {
    const index = await readSiteIndex(opts.site);
    report.redirects = redirectsFor(index.pages);
    if (opts.origin) {
      const today = new Date().toISOString().slice(0, 10);
      for (const [name, text] of [["robots.txt", renderRobots(opts.origin)], ["sitemap.xml", renderSitemap(opts.origin, index.pages.map((p) => p.route), today)]]) {
        if (await stat(join(dir, name)).catch(() => null)) continue;
        await writeFile(join(dir, name), text);
        report.seoFiles.push(name);
      }
    }
    for (const r of report.redirects) {
      const path = join(dir, stubPath(r.from));
      if (await stat(path).catch(() => null)) continue; // a real page lives there
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, redirectStub(r.to));
      report.stubs.push(stubPath(r.from));
    }
  }

  const hosting: [string, string][] = [
    ["vercel.json", renderVercelJson(report.redirects)],
    ["_headers", renderHeadersFile()],
    ["_redirects", renderRedirectsFile(report.redirects)],
  ];
  for (const [name, text] of hosting) {
    const authored = opts.sourceDir && (await stat(join(opts.sourceDir, name)).catch(() => null));
    if (!authored) await writeFile(join(dir, name), text);
    report.hostingFiles.push({ file: name, written: !authored });
  }

  const files = await listFiles(dir);
  const pages = new Map<string, string>();
  for (const f of files.filter((f) => f.endsWith(".html"))) pages.set(f, await readFile(join(dir, f), "utf8"));
  report.broken = findBrokenLinks(pages, new Set(files), new Set(report.redirects.map((r: Redirect) => r.from)));
  return report;
}

/** Add the analytics snippet to every page and the forms script to pages with forms. */
async function addServices(dir: string, htmlFiles: string[], forms?: FormsProvider, analytics?: Analytics): Promise<NonNullable<ShipReport["services"]>> {
  const result: NonNullable<ShipReport["services"]> = { forms: forms?.kind ?? null, analytics: analytics?.kind.replace("-domain", "") ?? null, found: [], pagesChanged: 0, files: [] };
  for (const f of htmlFiles) {
    const before = await readFile(join(dir, f), "utf8");
    let html = before;
    if (analytics) html = putInHead(html, "analytics", analyticsTag(analytics));
    if (forms) {
      const found = findForms(html, f);
      result.found.push(...found);
      html = found.length ? putInHead(html, "forms", formsTag()) : putInHead(html, "forms", "");
    }
    if (html !== before) {
      await writeFile(join(dir, f), html);
      result.pagesChanged++;
    }
  }
  if (forms && result.found.length) {
    await mkdir(join(dir, dirname(FORMS_SCRIPT)), { recursive: true });
    await writeFile(join(dir, FORMS_SCRIPT), formsScript(forms));
    result.files.push(FORMS_SCRIPT);
    if (forms.kind === "netlify") {
      await writeFile(join(dir, FORMS_FILE), netlifyFormsPage(result.found));
      result.files.push(FORMS_FILE);
    }
  }
  return result;
}
