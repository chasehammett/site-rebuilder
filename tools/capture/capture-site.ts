// `npm run capture`: capture one page, or crawl and capture a whole site,
// then write assets, fonts, briefs and the site index. Runs the audit too
// unless told not to.

import { mkdir, writeFile } from "node:fs/promises";
import { auditSite } from "../audit/audit-site.ts";
import { launch, type Viewport } from "../shared/browser.ts";
import { localRoute, siteSlug } from "../shared/naming.ts";
import { pagePaths, rel, sitePaths } from "../shared/research-paths.ts";
import { writeSiteIndex } from "../shared/site-index.ts";
import { blobProblem, matchBlob } from "./blob-media.ts";
import { AssetCollector, fontCssFor } from "./assets.ts";
import { renderBrief, renderContent, renderSpecs } from "./capture-report.ts";
import { capturePage, referencedUrls, type PageCapture } from "./capture-page.ts";
import { discoverPages } from "./crawl.ts";
import { ScriptCollector } from "./scripts.ts";

export interface CaptureOptions {
  crawl: boolean;
  maxPages: number;
  viewports: Viewport[];
  audit: boolean;
  site?: string;
  sequenceQuality: number;
  retina: boolean;
}

export async function captureSite(startUrl: string, o: CaptureOptions): Promise<{ site: string; pages: PageCapture[] }> {
  const site = o.site ?? siteSlug(startUrl);
  const s = sitePaths(site);
  await mkdir(s.dir, { recursive: true });
  const assets = new AssetCollector(s.publicDir, s.publicUrl);
  const scripts = new ScriptCollector();
  const browser = await launch();
  const pages: PageCapture[] = [];

  try {
    const urls = o.crawl ? await discoverPages(browser, startUrl, o.maxPages) : [startUrl];
    if (o.crawl) console.log(`Found ${urls.length} page(s):\n${urls.map((u) => `  ${u}`).join("\n")}`);
    for (const url of urls) pages.push(await capturePage(browser, url, site, { assets, scripts }, o.viewports, { sequenceQuality: o.sequenceQuality, retina: o.retina }));

    // Assets: fetch what pages reference but did not load, then write once.
    const families = pages.flatMap((p) => Object.values(p.design).flatMap((d) => d.loadedFonts.map((f) => f.family)));
    await assets.fetchMissing(browser, pages.flatMap(referencedUrls), assets.facesFor(families), pages[0]?.finalUrl);
    // Scroll videos played from blob: URLs: point them at the file they were made from.
    const downloads = assets.downloads();
    for (const p of pages) {
      for (const sc of p.scenes) {
        if (!sc.video?.src.startsWith("blob:")) continue;
        const original = matchBlob(sc.video.blob, downloads);
        if (original) sc.video.src = original;
        else p.problems.push(blobProblem(sc.video.src, sc.video.blob));
      }
    }
    const written = await assets.writeAll();
    await assets.saveStylesheets(s.stylesheets);
    const scriptEntries = await scripts.write(site);
    const breakpoints = assets.breakpoints();
    const keyframes = assets.keyframes();

    for (const p of pages) {
      const paths = pagePaths(site, p.page);
      const pageFamilies = Object.values(p.design).flatMap((d) => d.loadedFonts.map((f) => f.family));
      const fonts = fontCssFor(assets.facesFor(pageFamilies), written);
      p.problems.push(...fonts.missing);
      await writeFile(paths.fonts, fonts.css);
      await writeFile(paths.captureJson, JSON.stringify({ ...p, assets: [...written.values()] }, null, 2));
      const ctx = { capture: p, assets: written, breakpoints, keyframes, siteProblems: assets.problems, scripts: scriptEntries.filter((e) => e.pages.includes(p.page)) };
      await writeFile(paths.brief, renderBrief(ctx));
      await writeFile(paths.content, renderContent(ctx));
      await writeFile(paths.specs, renderSpecs(ctx));
    }

    await writeSiteIndex({
      site,
      origin: new URL(pages[0]?.finalUrl ?? startUrl).origin,
      capturedAt: new Date().toISOString(),
      pages: pages.map((p) => ({
        url: p.finalUrl, page: p.page, route: localRoute(p.finalUrl),
        title: p.design.desktop?.meta.title ?? "", sections: p.viewports.find((v) => v.name === "desktop")?.sections.length ?? 0,
      })),
    });
    console.log(`\nWrote ${rel(s.dir)}/ (${pages.length} page(s), ${scriptEntries.length} scripts and data files in ${rel(s.scriptsMd)}) and ${rel(s.publicDir)}/ (${written.size} asset URLs).`);
  } finally {
    await browser.close();
  }

  if (o.audit) {
    console.log("\nAuditing the source for issues to fix in the rebuild...");
    await auditSite(pages.map((p) => p.finalUrl), { site });
    console.log(`Wrote ${rel(s.siteAudit)} and an audit.md per page.`);
  }
  return { site, pages };
}
