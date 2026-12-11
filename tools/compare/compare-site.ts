// `npm run compare`: score one page, one section, or every captured page of a
// site against the local rebuild.

import { writeFile } from "node:fs/promises";
import { launch, type Viewport } from "../shared/browser.ts";
import { localUrlFor } from "../shared/local-url.ts";
import { rel, sitePaths } from "../shared/research-paths.ts";
import { readSiteIndex, type SitePage } from "../shared/site-index.ts";
import { renderSiteSummary, type SiteRow } from "./compare-report.ts";
import { comparePage } from "./compare-page.ts";

export { localUrlFor };

export interface CompareRun {
  site: string;
  pages: SitePage[]; // which pages to compare
  localBase: string; // e.g. http://localhost:3000
  viewports: Viewport[];
  threshold: number;
  freeze?: boolean;
  worst: number;
  section?: string;
}

export async function compareSite(run: CompareRun): Promise<{ pass: boolean; rows: SiteRow[] }> {
  const browser = await launch();
  const rows: SiteRow[] = [];
  try {
    for (const p of run.pages) {
      const local = localUrlFor(run.localBase, p.route);
      try {
        const result = await comparePage(browser, {
          site: run.site, page: p.page, source: p.url, local, viewports: run.viewports,
          threshold: run.threshold, worst: run.worst, section: run.section, freeze: run.freeze,
        });
        rows.push({ page: p.page, route: p.route, result });
      } catch (e) {
        rows.push({ page: p.page, route: p.route, result: null, error: (e as Error).message.split("\n")[0] });
      }
    }
  } finally {
    await browser.close();
  }
  const pass = rows.every((r) => r.result?.pass);
  if (run.pages.length > 1) {
    const path = sitePaths(run.site).compareSummary;
    await writeFile(path, renderSiteSummary(run.site, run.localBase, run.threshold, rows));
    console.log(`Summary: ${rel(path)}`);
  }
  return { pass, rows };
}

export async function pagesToCompare(site: string, which: { all?: boolean; page?: string }): Promise<SitePage[]> {
  const index = await readSiteIndex(site);
  if (which.all) return index.pages;
  const wanted = which.page ?? "home";
  const page = index.pages.find((p) => p.page === wanted) ?? (which.page ? undefined : index.pages[0]);
  if (!page) throw new Error(`Page "${wanted}" is not in research/${site}/site.json. Captured: ${index.pages.map((p) => p.page).join(", ")}`);
  return [page];
}
