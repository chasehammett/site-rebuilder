// Runs the audit: loads each page at desktop and mobile, gathers facts,
// checks the site as a whole (robots, sitemap, redirects, links), and writes
// audit.md / audit.json per page plus a site summary.

import { mkdir, writeFile } from "node:fs/promises";
import type { Browser, BrowserContext } from "playwright";
import { gotoChecked, launch, newContext, openAndSettle, VIEWPORTS } from "../shared/browser.ts";
import { pageSlug, siteSlug } from "../shared/naming.ts";
import { pagePaths, sitePaths } from "../shared/research-paths.ts";
import { sniffFormat } from "../shared/sniff.ts";
import { withTimeLimit } from "../shared/time-limit.ts";
import { probeFacts, probeTiming } from "./audit-probe.ts";
import { renderAudit } from "./audit-report.ts";
import { checkPage, checkSite, mergeIssues } from "./checks/index.ts";
import type { Issue, PageFacts, ResourceFact, SiteFacts } from "./types.ts";

const AUDIT_VIEWPORTS = VIEWPORTS.filter((v) => v.name === "desktop" || v.name === "mobile");

export interface PageAudit {
  url: string;
  issues: Issue[];
  facts: PageFacts[];
}

export async function auditPageFacts(browser: Browser, url: string): Promise<PageFacts[]> {
  const out: PageFacts[] = [];
  for (const vp of AUDIT_VIEWPORTS) {
    const ctx = await newContext(browser, vp);
    const page = await ctx.newPage();
    const consoleErrors: string[] = [];
    const responses: { url: string; type: string; status: number; size: Promise<number>; head: Promise<Buffer | null> }[] = [];
    let collecting = false;
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => consoleErrors.push(e.message.slice(0, 200)));
    page.on("response", (r) => {
      const type = r.request().resourceType();
      if (!collecting || type === "document") return;
      // Video and audio stream in ranges and can be tens of megabytes; reading
      // the whole body into memory can crash the browser, so their size comes
      // from the response's own accounting instead.
      const body = type === "media" ? Promise.resolve(null) : r.body().catch(() => null);
      responses.push({
        url: r.url(), type, status: r.status(),
        size: body.then(async (b) => b?.length ?? Math.max(0, (await r.request().sizes().catch(() => ({ responseBodySize: 0 }))).responseBodySize)),
        head: type === "image" ? body.then((b) => b?.subarray(0, 64) ?? null) : Promise.resolve(null),
      });
    });
    page.on("requestfailed", (req) => {
      if (collecting && req.resourceType() !== "document" && req.failure()?.errorText !== "net::ERR_ABORTED") {
        responses.push({ url: req.url(), type: req.resourceType(), status: 0, size: Promise.resolve(0), head: Promise.resolve(null) });
      }
    });

    // A transient failure of the page itself is retried; failures of the final load are real.
    collecting = true;
    let nav = await gotoChecked(page, url, vp.name);
    if (consoleErrors.length && nav.ok()) {
      // Errors from an earlier failed attempt are not the page's fault.
      consoleErrors.length = 0;
      responses.length = 0;
      nav = await gotoChecked(page, url, vp.name);
    }
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    const timing = await page.evaluate(probeTiming);
    // Scroll through so lazy content exists before facts are read.
    await openAndSettle(page, url, vp, true);
    const probed = await page.evaluate(probeFacts);

    // Stop collecting first: pages that keep making requests (heartbeats, polling)
    // would otherwise grow the list while it is being read, and never finish.
    collecting = false;
    const resources: ResourceFact[] = [];
    const formats = new Map<string, string>();
    for (const r of [...responses]) {
      // A response that never completes (streaming, long polling) must not stall the audit.
      const bytes = await withTimeLimit(r.size, 5_000, 0);
      const head = await withTimeLimit(r.head, 1_000, null);
      if (head) formats.set(r.url, sniffFormat(head).format);
      resources.push({ url: r.url, type: r.type, bytes, status: r.status });
    }
    const sizes = new Map(resources.map((r) => [r.url, r.bytes]));
    for (const img of probed.images) {
      img.bytes = sizes.get(img.src);
      img.format = formats.get(img.src);
    }
    out.push({
      ...probed, url, viewport: vp.name, status: nav.status(), headers: nav.headers(),
      resources: dedupe(resources), consoleErrors, timing,
    });
    await ctx.close().catch(() => undefined);
  }
  return out;
}

function dedupe(resources: ResourceFact[]): ResourceFact[] {
  const by = new Map<string, ResourceFact>();
  for (const r of resources) {
    const seen = by.get(r.url);
    if (!seen || (seen.status === 0 && r.status)) by.set(r.url, r);
  }
  return [...by.values()];
}

async function gatherSiteFacts(ctx: BrowserContext, origin: string, pages: PageFacts[][]): Promise<SiteFacts> {
  const get = async (u: string, opts: { maxRedirects?: number } = {}) =>
    ctx.request.get(u, { timeout: 15_000, maxRedirects: opts.maxRedirects ?? 5, failOnStatusCode: false }).catch(() => null);

  const robots = await get(`${origin}/robots.txt`);
  const robotsText = robots?.ok() ? await robots.text() : "";
  const robotsFound = Boolean(robots?.ok()) && !/<html/i.test(robotsText.slice(0, 200));
  const sitemaps = [...robotsText.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  const disallowAll = /user-agent:\s*\*\s*[\r\n]+(?:[^\r\n]*[\r\n]+)*?\s*disallow:\s*\/\s*$/im.test(robotsText);
  let sitemapFound = false;
  // A preview or staging copy lists the production sitemap URL; check the same path here too.
  const sameHost = sitemaps.flatMap((u) => { try { const x = new URL(u); return x.origin === origin ? [] : [origin + x.pathname]; } catch { return []; } });
  for (const u of sitemaps.length ? [...sitemaps, ...sameHost] : [`${origin}/sitemap.xml`]) {
    const r = await get(u);
    if (r?.ok() && /<(urlset|sitemapindex)/i.test((await r.text()).slice(0, 2000))) { sitemapFound = true; break; }
  }

  let httpRedirectsToHttps: boolean | null = null;
  if (origin.startsWith("https:")) {
    const r = await get(origin.replace("https:", "http:"));
    httpRedirectsToHttps = r ? r.url().startsWith("https:") : null;
  }

  // Every distinct link across all pages, checked once.
  const linkPages = new Map<string, Set<string>>();
  for (const facts of pages) {
    const desktop = facts[0];
    for (const l of desktop.links) {
      if (!/^https?:/i.test(l.href)) continue;
      const u = l.href.split("#")[0];
      if (!linkPages.has(u)) linkPages.set(u, new Set());
      linkPages.get(u)!.add(new URL(desktop.url).pathname);
    }
  }
  const urls = [...linkPages.keys()].slice(0, 200);
  const links: SiteFacts["links"] = [];
  for (let i = 0; i < urls.length; i += 8) {
    await Promise.all(urls.slice(i, i + 8).map(async (u) => {
      let res = await ctx.request.fetch(u, { method: "HEAD", timeout: 12_000, failOnStatusCode: false }).catch((e: Error) => e);
      if (res instanceof Error || res.status() >= 400) {
        res = await ctx.request.get(u, { timeout: 15_000, failOnStatusCode: false }).catch((e: Error) => e);
      }
      links.push(res instanceof Error
        ? { url: u, status: 0, error: res.message.split("\n")[0].slice(0, 80), fromPages: [...linkPages.get(u)!] }
        : { url: u, status: res.status(), fromPages: [...linkPages.get(u)!] });
    }));
  }

  return {
    origin,
    robotsTxt: { found: robotsFound, sitemaps, disallowAll },
    sitemapFound,
    httpRedirectsToHttps,
    links,
    pages: pages.map((f) => ({ url: f[0].url, title: f[0].meta.title, description: f[0].meta.description })),
  };
}

export interface SiteAudit {
  site: string;
  origin: string;
  pages: PageAudit[];
  siteIssues: Issue[];
  all: Issue[];
}

/** Audit a list of pages from one site and write every report. */
export async function auditSite(urls: string[], options: { site?: string; label?: string } = {}): Promise<SiteAudit> {
  const site = options.site ?? siteSlug(urls[0]);
  const origin = new URL(urls[0]).origin;
  let browser = await launch();
  const pages: PageAudit[] = [];
  try {
    for (const url of urls) {
      // A page that crashed the browser must not stall the pages after it.
      if (!browser.isConnected()) browser = await launch();
      const facts = await auditPageFacts(browser, url);
      pages.push({ url, facts, issues: checkPage(facts) });
      console.log(`  audited ${new URL(url).pathname}: ${pages.at(-1)!.issues.length} issue types`);
    }
    if (!browser.isConnected()) browser = await launch();
    const ctx = await browser.newContext();
    const siteFacts = await gatherSiteFacts(ctx, origin, pages.map((p) => p.facts));
    await ctx.close();
    const siteIssues = checkSite(siteFacts);
    const all = mergeIssues([...pages.flatMap((p) => p.issues), ...siteIssues]);
    const result = { site, origin, pages, siteIssues, all };
    if (!options.label) await writeReports(result);
    return result;
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function writeReports(a: SiteAudit): Promise<void> {
  for (const p of a.pages) {
    const paths = pagePaths(a.site, pageSlug(p.url));
    await mkdir(paths.dir, { recursive: true });
    await writeFile(paths.audit, renderAudit(`Audit: ${p.url}`, p.issues, [p.url]));
    await writeFile(paths.auditJson, JSON.stringify({ url: p.url, issues: p.issues, timing: p.facts.map((f) => ({ viewport: f.viewport, ...f.timing })) }, null, 2));
  }
  const s = sitePaths(a.site);
  await mkdir(s.dir, { recursive: true });
  await writeFile(s.siteAudit, renderAudit(`Site audit: ${a.origin}`, a.all, a.pages.map((p) => p.url)));
  await writeFile(s.siteAuditJson, JSON.stringify({ origin: a.origin, auditedAt: new Date().toISOString(), pages: a.pages.map((p) => p.url), issues: a.all, siteIssues: a.siteIssues }, null, 2));
}
