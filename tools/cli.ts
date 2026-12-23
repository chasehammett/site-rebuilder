#!/usr/bin/env node
// Entry point for every npm script. Run `npm run help` for usage.

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auditSite } from "./audit/audit-site.ts";
import { auditTargets } from "./audit/audit-urls.ts";
import { diffAudits, renderAuditDiff } from "./audit/audit-report.ts";
import { mergeIssues } from "./audit/checks/index.ts";
import { missingSecurityHeaders } from "./audit/checks/security.ts";
import type { Issue } from "./audit/types.ts";
import { captureSite } from "./capture/capture-site.ts";
import { compareSite, localUrlFor, pagesToCompare } from "./compare/compare-site.ts";
import { exportHtml } from "./export/export-html.ts";
import { startStaticServer } from "./export/static-server.ts";
import { fillFromOrigin, mirrorSite, mirrorSummary } from "./mirror/mirror-site.ts";
import { writeSeoFiles } from "./export/seo-files.ts";
import { MIRROR_ORIGIN } from "./mirror/mirror-paths.ts";
import { renderShipReport } from "./ship/ship-report.ts";
import { shipSite } from "./ship/ship-site.ts";
import { planSite, type Target } from "./plan/section-briefs.ts";
import { pickViewports } from "./shared/browser.ts";
import { pageSlug, siteSlug } from "./shared/naming.ts";
import { pagePaths, rel, ROOT, sitePaths } from "./shared/research-paths.ts";
import { readSiteIndex } from "./shared/site-index.ts";

const USAGE = `
site-rebuilder commands (pass arguments after --, e.g. npm run capture -- https://site.com)

  capture <url> [--crawl] [--max-pages 25] [--viewports mobile,desktop] [--no-audit]
          [--sequence-quality 0.75] [--retina]
      Measure the source: screenshots, scroll frames, scenes, hover states, assets,
      scripts, fonts, specs, copy. Also audits it (skip with --no-audit).
      --retina records scroll-animation frames at 2x (sharper, about 4x the bytes).

  audit <url> [more urls on the same site] [--crawl] [--max-pages 25] [--site <name>]
      Audit any site for SEO, accessibility, performance, reliability, security, content and conversion issues.
      Several URLs audit just those pages in one run; --crawl discovers pages from the first.

  audit --rebuild <site> [--local http://localhost:4000]
      Audit the production build (npm run build && npm run preview) and list which
      source issues it fixed, kept, or introduced. Unbuilt routes are skipped.

  plan <site> [--page home] [--target next|html]
      Write one work order per section so builders can work in parallel.

  compare <site|url> [--page home | --all] [--section s03] [--local http://localhost:3000]
          [--threshold 0.1] [--viewports mobile,desktop] [--live-clock]
      Score the rebuild against the source. Exit code 0 only on PASS.
      Both pages are filmed on the same frozen clock (same moment, same random numbers,
      videos on the same frame), so live animations do not count as differences.
      --live-clock films them in real time instead.

  mirror <url> [--crawl] [--max-pages 25]
      Working offline copy in mirror/<site>/: original HTML, CSS, JS and every file the
      site's own server sends, at the same paths. The site's scripts run unchanged.

  mirror-serve <site> [--port 4100] [--fill]
      Serve the mirror. Compare against it with --local http://localhost:4100.
      --fill fetches any file still missing from the live site on first request and keeps it.

  edit [--target next|html] [--dir html] [--port 3000]
      Edit the rebuild in your browser: turn on Edit, click text to type, click an image
      to replace it, then Save writes the change into the source files.
      next (default): starts next dev behind the editor and edits src/.
      html: serves the plain-HTML target (--dir, default html) and edits its files.
      Replacement images are stored in edited/ (public/edited for Next).

  seo-files <site> --origin https://www.example.com [--target next|html]
      Write robots.txt and sitemap.xml for the rebuild.

  export-html
      Build dist/html/ from the plain-HTML target, with only the assets it uses.
      The site's own CSS and JS get content-hashed names and the CSS is minified.

  ship [<site>] [--target next|html] [--dir out] [--origin https://www.example.com] [--no-images]
       [--forms netlify|formspree:<id>] [--analytics plausible:<pa-id>|umami:<id>|cloudflare:<token>|vercel]
      Finish a build for production, in place: responsive WebP images with srcset,
      sizes, width/height and lazy loading measured from the real layout; redirects
      from the source site's old URLs; security and cache headers for Vercel, Netlify
      and Cloudflare; robots.txt and sitemap.xml if missing (with --origin); and a
      broken-link check. Exit code 1 on any broken internal link.
      --forms makes the site's forms send messages (Netlify Forms or Formspree), with a
      spam trap and a thank-you message. --analytics adds a visitor-counting snippet.
      Run after npm run build (Next, writes into out/) or npm run export:html (HTML).

  verify [--local http://localhost:4000] [--threshold 0.1] [--live-clock]
      For CI: compare every captured page of every site and audit the rebuild.
      Run against the production build. Exit code 0 only if everything passes.
`;

function parse(argv: string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { positional.push(a); continue; }
    const [k, v] = a.slice(2).split("=");
    if (v !== undefined) flags[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) flags[k] = argv[++i];
    else flags[k] = true;
  }
  return { positional, flags };
}

const str = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const toUrl = (v: string): string => new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).href;
const isUrl = (v: string): boolean => /^https?:\/\//.test(v) || /\.[a-z]{2,}(\/|$)/i.test(v);

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parse(rest);
  const maxPages = Number(str(flags["max-pages"]) ?? 25);

  switch (command) {
    case "capture": {
      if (!positional[0]) throw new Error("Usage: npm run capture -- <url>");
      const url = toUrl(positional[0]);
      console.log(`Capturing ${url}${flags.crawl ? ` and up to ${maxPages} linked pages` : ""}`);
      await captureSite(url, {
        crawl: Boolean(flags.crawl), maxPages, viewports: pickViewports(str(flags.viewports)), audit: !flags["no-audit"], site: str(flags.site),
        sequenceQuality: Number(str(flags["sequence-quality"]) ?? 0.75), retina: Boolean(flags.retina),
      });
      return 0;
    }

    case "audit": {
      if (flags.rebuild) return auditRebuild(String(flags.rebuild), str(flags.local) ?? "http://localhost:4000");
      const targets = auditTargets(positional);
      for (const u of targets.skipped) console.log(`Skipping ${u}: one audit covers one site`);
      const url = targets.urls[0];
      let urls = targets.urls;
      if (flags.crawl) {
        const { launch } = await import("./shared/browser.ts");
        const { discoverPages } = await import("./capture/crawl.ts");
        const browser = await launch();
        urls = await discoverPages(browser, url, maxPages).finally(() => browser.close());
      }
      console.log(`Auditing ${urls.length} page(s)`);
      const result = await auditSite(urls, { site: str(flags.site) });
      const n = (s: string): number => result.all.filter((i) => i.severity === s).length;
      console.log(`\n${n("high")} high, ${n("medium")} medium, ${n("low")} low. Report: ${rel(sitePaths(result.site).siteAudit)}`);
      return 0;
    }

    case "plan": {
      const site = positional[0];
      if (!site) throw new Error("Usage: npm run plan -- <site>");
      const target = (str(flags.target) ?? "next") as Target;
      const written = await planSite(isUrl(site) ? siteSlug(toUrl(site)) : site, target, str(flags.page));
      console.log(`Wrote work orders:\n${written.map((w) => `  ${w}`).join("\n")}`);
      return 0;
    }

    case "compare": {
      const arg = positional[0];
      if (!arg) throw new Error("Usage: npm run compare -- <site|url>");
      const site = isUrl(arg) ? siteSlug(toUrl(arg)) : arg;
      const page = str(flags.page) ?? (isUrl(arg) ? pageSlug(toUrl(arg)) : undefined);
      const pages = await pagesToCompare(site, { all: Boolean(flags.all), page });
      const localBase = str(flags.local) ?? "http://localhost:3000";
      const threshold = Number(str(flags.threshold) ?? 0.1);
      console.log(`Comparing ${pages.length} page(s) of ${site} with ${localBase}${str(flags.section) ? `, section ${flags.section} only` : ""}`);
      const r = await compareSite({ site, pages, localBase, viewports: pickViewports(str(flags.viewports)), threshold, worst: Number(str(flags.worst) ?? 3), section: str(flags.section), freeze: !flags["live-clock"] });
      for (const row of r.rows) console.log(`${row.result?.pass ? "PASS" : "FAIL"} ${row.route} ${row.result ? row.result.reportPath : row.error}`);
      return r.pass ? 0 : 1;
    }

    case "mirror": {
      if (!positional[0]) throw new Error("Usage: npm run mirror -- <url> [--crawl]");
      const url = toUrl(positional[0]);
      console.log(`Mirroring ${url}${flags.crawl ? ` and up to ${maxPages} linked pages` : ""}`);
      console.log(mirrorSummary(await mirrorSite(url, { crawl: Boolean(flags.crawl), maxPages, site: str(flags.site) })));
      return 0;
    }

    case "mirror-serve": {
      const site = positional[0];
      if (!site) throw new Error("Usage: npm run mirror-serve -- <site>");
      const port = Number(str(flags.port) ?? 4100);
      const dir = sitePaths(site).mirrorDir;
      // A site's code may fetch CDN files root-relative when it does not recognise the hostname
      // (Lusion sets its CDN path only on lusion.co), so each copied CDN folder is a fallback root.
      const meta = JSON.parse(await readFile(join(dir, "mirror.json"), "utf8").catch(() => "{}")) as { cdns?: string[] };
      const roots = [dir, ...(meta.cdns ?? []).map((host) => join(dir, "_ext", host))];
      await startStaticServer({ roots, port, originToken: MIRROR_ORIGIN, onMissing: flags.fill ? (path, search) => fillFromOrigin(dir, path, search) : undefined });
      console.log(`Serving ${rel(sitePaths(site).mirrorDir)}/ at http://localhost:${port} (Ctrl+C to stop)`);
      return new Promise<number>(() => undefined); // keep serving
    }

    case "seo-files": {
      const site = positional[0];
      const origin = str(flags.origin);
      if (!site || !origin) throw new Error("Usage: npm run seo-files -- <site> --origin https://www.example.com");
      const files = await writeSeoFiles(site, origin, (str(flags.target) ?? "next") as "next" | "html");
      console.log(`Wrote ${files.map((f) => rel(f)).join(", ")}`);
      return 0;
    }

    case "export-html": {
      const r = await exportHtml();
      console.log(`Wrote ${rel(r.dir)}/: ${r.pages} page(s), ${r.assets} asset path(s). Deploy that folder to any static host.`);
      return 0;
    }

    case "ship": {
      const site = positional[0];
      const target = (str(flags.target) ?? "next") as "next" | "html";
      const dir = join(ROOT, str(flags.dir) ?? (target === "html" ? "dist/html" : "out"));
      const sourceDir = flags.dir ? undefined : join(ROOT, target === "html" ? "html" : "public");
      const origin = str(flags.origin);
      if (origin && !site) throw new Error("--origin needs a site: npm run ship -- <site> --origin https://www.example.com");
      const { parseForms, parseAnalytics } = await import("./ship/site-services.ts");
      const forms = str(flags.forms) ? parseForms(str(flags.forms)!) : undefined;
      const analytics = str(flags.analytics) ? parseAnalytics(str(flags.analytics)!) : undefined;
      const report = await shipSite({ dir, sourceDir, site, origin: origin && toUrl(origin).replace(/\/$/, ""), images: !flags["no-images"], forms, analytics, log: console.log });
      const md = renderShipReport(report);
      if (site) {
        const out = join(sitePaths(site).dir, "ship-report.md");
        await writeFile(out, md);
        console.log(`Report: ${rel(out)}`);
      }
      const resized = report.images?.images.filter((i) => i.variants.length).length ?? 0;
      const services = report.services ? `${report.services.forms ? `, ${report.services.found.length} form(s) wired to ${report.services.forms}` : ""}${report.services.analytics ? `, ${report.services.analytics} analytics on every page` : ""}` : "";
      console.log(`Shipped ${report.dir}: ${resized} image(s) made responsive, ${report.redirects.length} redirect(s), hosting files written${services}.`);
      if (report.broken.length) {
        for (const b of report.broken) console.log(`  broken link in ${b.file}: ${b.link}`);
        console.log(`FAIL: ${report.broken.length} broken internal link(s).`);
        return 1;
      }
      return 0;
    }

    case "edit": {
      const port = Number(str(flags.port) ?? 3000);
      const { startHtmlEditor, startNextEditor } = await import("./edit/edit-server.ts");
      if (str(flags.target) === "html" || flags.dir) {
        const dir = join(ROOT, str(flags.dir) ?? "html");
        await startHtmlEditor(dir, [join(ROOT, "public")], port);
        console.log(`Editing ${rel(dir)}/ at http://localhost:${port} (Ctrl+C to stop)`);
      } else {
        const { spawn } = await import("node:child_process");
        const nextPort = port + 1;
        const next = spawn(process.execPath, [join(ROOT, "node_modules", "next", "dist", "bin", "next"), "dev", "-p", String(nextPort)], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
        process.on("exit", () => next.kill());
        process.on("SIGINT", () => process.exit(0));
        await startNextEditor(ROOT, nextPort, port);
        console.log(`Editing src/ at http://localhost:${port} (next dev runs behind it on :${nextPort}; Ctrl+C to stop)`);
      }
      return new Promise<number>(() => undefined); // keep serving
    }

    case "verify": {
      const localBase = str(flags.local) ?? "http://localhost:4000";
      const sites = await capturedSites();
      if (!sites.length) {
        console.log("No captured sites in research/. Nothing to verify.");
        return 0;
      }
      let ok = true;
      for (const site of sites) {
        console.log(`\n== ${site}`);
        const pages = await pagesToCompare(site, { all: true });
        const r = await compareSite({ site, pages, localBase, viewports: pickViewports(str(flags.viewports)), threshold: Number(str(flags.threshold) ?? 0.1), worst: 3, freeze: !flags["live-clock"] });
        const auditCode = await auditRebuild(site, localBase);
        ok = ok && r.pass && auditCode === 0;
      }
      console.log(ok ? "\nverify: PASS" : "\nverify: FAIL (see compare-summary.md and audit-rebuild.md per site)");
      return ok ? 0 : 1;
    }

    default:
      console.log(USAGE);
      return command && command !== "help" ? 2 : 0;
  }
}

/** Sites with a capture index under research/. */
async function capturedSites(): Promise<string[]> {
  const entries = await readdir(join(ROOT, "research"), { withFileTypes: true }).catch(() => []);
  const sites: string[] = [];
  for (const e of entries) {
    if (e.isDirectory() && (await stat(sitePaths(e.name).siteJson).catch(() => null))) sites.push(e.name);
  }
  return sites;
}

/**
 * Audit every rebuilt page and compare with the source audit. Run it against
 * the production build (npm run build && npm run preview): a dev server adds
 * megabytes of tooling that would be reported as the site's own weight.
 */
async function auditRebuild(site: string, localBase: string): Promise<number> {
  const index = await readSiteIndex(site);
  const live: typeof index.pages = [];
  for (const p of index.pages) {
    const res = await fetch(localUrlFor(localBase, p.route)).catch(() => null);
    if (res?.ok) live.push(p);
    else console.log(`  skipping ${p.route}: ${res ? `HTTP ${res.status}` : "unreachable"} (not rebuilt yet)`);
  }
  if (!live.length) throw new Error(`No rebuilt pages answer at ${localBase}. Start the build first: npm run build && npm run preview`);
  console.log(`Auditing ${live.length} rebuilt page(s) of ${site} at ${localBase}`);
  const rebuild = await auditSite(live.map((p) => localUrlFor(localBase, p.route)), { site, label: "rebuild" });

  // On localhost, transport checks describe the local server, not the site, so
  // hosting issues are skipped. The one exception is security headers: the
  // preview server applies the _headers file `npm run ship` writes, exactly
  // as the host will, so those are checked against what it actually sends.
  const local = /localhost|127\.0\.0\.1/.test(localBase);
  const relevant = (issues: Issue[]): Issue[] => (local ? issues.filter((i) => i.fixWhere !== "hosting" || i.id === "sec/headers") : issues);
  if (local) {
    for (const [i, p] of live.entries()) {
      const res = await fetch(localUrlFor(localBase, p.route));
      const missing = missingSecurityHeaders(Object.fromEntries(res.headers));
      const page = rebuild.pages[i];
      page.issues = page.issues.filter((x) => x.id !== "sec/headers");
      const source = JSON.parse(await readFile(pagePaths(site, p.page).auditJson, "utf8").catch(() => '{"issues":[]}')) as { issues: Issue[] };
      const before = source.issues.find((x) => x.id === "sec/headers");
      // Only comparable when the source was flagged too (an http source is never checked).
      if (before && missing.length) {
        page.issues.push({
          id: "sec/headers", category: "Security", severity: missing.includes("Strict-Transport-Security") ? "medium" : "low", fixWhere: "hosting",
          title: `Missing security headers: ${missing.join(", ")}`,
          detail: "These headers stop downgrade attacks, MIME sniffing, clickjacking and referrer leaks at no cost.",
          fix: "Run npm run ship and deploy the _headers or vercel.json it writes.",
          where: before.where, count: 1,
        });
      }
    }
    rebuild.all = mergeIssues([...rebuild.pages.flatMap((p) => p.issues), ...rebuild.siteIssues]);
  }
  const siteAudit = JSON.parse(await readFile(sitePaths(site).siteAuditJson, "utf8").catch(() => "{}")) as { siteIssues?: Issue[] };
  const sourceAll: Issue[] = [...(siteAudit.siteIssues ?? [])];
  for (const [i, p] of live.entries()) {
    const paths = pagePaths(site, p.page);
    const source = JSON.parse(await readFile(paths.auditJson, "utf8").catch(() => '{"issues":[]}')) as { issues: Issue[] };
    sourceAll.push(...source.issues);
    await writeFile(paths.rebuildAudit, renderAuditDiff(`Rebuild audit: ${p.route}`, diffAudits(relevant(source.issues), relevant(rebuild.pages[i].issues))));
  }
  const overall = diffAudits(relevant(mergeIssues(sourceAll)), relevant(rebuild.all));
  const path = sitePaths(site).siteAudit.replace(/audit\.md$/, "audit-rebuild.md");
  const note = [local && "hosting checks other than security headers skipped on localhost", live.length < index.pages.length && `${live.length} of ${index.pages.length} pages rebuilt`].filter(Boolean).join("; ");
  await writeFile(path, renderAuditDiff(`Rebuild audit: ${site}${note ? ` (${note})` : ""}`, overall));
  console.log(`\nFixed ${overall.fixed.length}, still present ${overall.remaining.length}, new ${overall.introduced.length}. Report: ${rel(path)}`);
  return overall.introduced.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e: Error) => {
  console.error(e.message);
  process.exit(2);
});
