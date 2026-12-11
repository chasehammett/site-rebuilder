// Score one rebuilt page against its source at the same viewports, section by
// section and frame by frame, and say exactly what to fix next.

import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, BrowserContext } from "playwright";
import { frameStops, freezeClock, FrozenClockStuck, fullScreenshot, installClock, isVirtualScroll, MAX_HEIGHT, newContext, openAndSettle, scrollFrames, type Frame, type Viewport, wheelFrames } from "../shared/browser.ts";
import { namesAt } from "../shared/geometry.ts";
import { pct } from "../shared/markdown.ts";
import { fileSafe } from "../shared/naming.ts";
import { inPageHealth, inPageSections, type Health, type SectionInfo } from "../shared/page-probes.ts";
import { pagePaths, rel } from "../shared/research-paths.ts";
import { healthIssues, renderReport } from "./compare-report.ts";
import { missingLines } from "./copy-check.ts";
import { inPageDiff, type DiffArgs } from "./pixel-diff.ts";
import { bandsToRegions, grade, rankSections, sectionPenalty, type Region, type SectionScore } from "./scoring.ts";

const BAND = 50;

interface Snapshot {
  png: Buffer;
  height: number;
  distorted: boolean;
  frames: Frame[];
  virtual: boolean; // scrolls with JavaScript; frames were taken with wheel input
  sections: SectionInfo[];
  text: string;
  linkTexts: string[];
  health: Health;
  consoleErrors: string[];
  failedRequests: string[];
  hotlinked: string[];
}

/**
 * @param stops scroll positions to film (the source's), or [] for none
 * @param wheelCount film this many wheel-driven frames (when the source scrolls with JavaScript)
 */
async function snapshot(browser: Browser, vp: Viewport, url: string, sourceHost: string | null, stops?: number[], wheelCount?: number, freeze = false): Promise<Snapshot> {
  const ctx = await newContext(browser, vp);
  try {
    return await filmPage(ctx, vp, url, sourceHost, stops, wheelCount, freeze);
  } catch (e) {
    // A page stuck in its own code must not keep running: close it (with a limit, in case closing hangs too).
    await Promise.race([ctx.close().catch(() => undefined), new Promise((done) => setTimeout(done, 10_000))]);
    throw e;
  }
}

async function filmPage(ctx: BrowserContext, vp: Viewport, url: string, sourceHost: string | null, stops: number[] | undefined, wheelCount: number | undefined, freeze: boolean): Promise<Snapshot> {
  const page = await ctx.newPage();
  if (freeze) await installClock(page);
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const hotlinked = new Set<string>();
  if (sourceHost) {
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });
    page.on("pageerror", (e) => consoleErrors.push(e.message.slice(0, 300)));
    page.on("requestfailed", (r) => {
      // ERR_ABORTED is the page cancelling its own request (navigation, superseded fetch), not a failure.
      if (r.failure()?.errorText !== "net::ERR_ABORTED") failedRequests.push(`${r.url()} (${r.failure()?.errorText ?? "failed"})`);
    });
    page.on("response", (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} (HTTP ${r.status()})`); });
    page.on("request", (r) => {
      const host = new URL(r.url()).host.replace(/^www\./, "");
      if (host === sourceHost) hotlinked.add(r.url());
    });
  }
  const status = await openAndSettle(page, url, vp);
  if (status >= 400) {
    await ctx.close();
    throw new Error(sourceHost ? `${url} returns HTTP ${status}: not rebuilt yet` : `Source ${url} returns HTTP ${status}`);
  }
  if (freeze) await freezeClock(page);
  // Visitor views first; the full-page screenshot resizes the viewport, which some sites react to.
  const sections = await page.evaluate(inPageSections);
  const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  const virtual = isVirtualScroll(scrollHeight, vp.height);
  const frames = stops?.length === 0 ? []
    : wheelCount !== undefined ? await wheelFrames(page, vp, wheelCount, false)
    : virtual ? await wheelFrames(page, vp)
    : await scrollFrames(page, stops ?? frameStops(scrollHeight, vp.height));
  const text = [...new Set([await page.evaluate(() => document.body.innerText), ...frames.map((f) => f.text)].flatMap((t) => t.split("\n")))].join("\n");
  const linkTexts = await page.evaluate(() =>
    [...document.querySelectorAll("a[href]")].map((a) => ((a as HTMLElement).innerText || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim()).filter(Boolean));
  const health = await page.evaluate(inPageHealth);
  const shot = await fullScreenshot(page);
  await ctx.close();
  const distorted = Math.abs(shot.imageHeight - Math.min(shot.scrollHeight, MAX_HEIGHT)) > 4;
  return { virtual, png: shot.png, height: shot.scrollHeight, distorted, frames, sections, text, linkTexts, health, consoleErrors, failedRequests, hotlinked: [...hotlinked] };
}

export interface ViewportResult {
  viewport: string;
  penalty: number;
  structural: number;
  framePenalty: number;
  frames: { y: number; mismatch: number; file?: string }[];
  pageMismatch: number;
  sourceHeight: number;
  localHeight: number;
  mode: "sections" | "page";
  note: string;
  sections: (SectionScore & { clipped: boolean })[];
  regions: (Region & { sections: string[] })[];
  missingText: string[];
  missingLinks: string[];
  health: { consoleErrors: string[]; failedRequests: string[]; brokenImages: string[]; overflowX: number; hotlinked: string[] };
  images: { sideBySide: string; crops: { name: string; file: string }[] };
}

export interface CompareOptions {
  site: string;
  page: string; // page slug
  source: string; // source URL
  local: string; // rebuild URL
  viewports: Viewport[];
  threshold: number; // max penalty, e.g. 0.1 = 90% match
  worst: number; // how many worst sections get diff images
  section?: string; // score only this section id (e.g. "s03"): fast check for one builder
  freeze?: boolean; // film both pages on a frozen clock, videos paused on the same frame
  clockNote?: string; // set when the frozen clock had to be abandoned for this page
}

export interface PageResult {
  pass: boolean;
  results: ViewportResult[];
  reportPath: string;
}

const toBuf = (dataUrl: string): Buffer => Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
const idOf = (s: SectionInfo): number | null => {
  const m = /^s(\d+)/i.exec(s.marker ?? "");
  return m ? Number(m[1]) : null;
};

export async function comparePage(browser: Browser, o: CompareOptions): Promise<PageResult> {
  const paths = pagePaths(o.site, o.page);
  // A single-section run writes to its own folder so parallel builders never overwrite each other.
  const dir = o.section ? join(paths.dir, "compare", `section-${o.section}`) : paths.compareLatest;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const sourceHost = new URL(o.source).host.replace(/^www\./, ""); // host includes the port

  const results: ViewportResult[] = [];
  let clockNote: string | undefined;
  const diffContext = await browser.newContext();
  try {
    const diffPage = await diffContext.newPage();
    let freeze = o.freeze ?? false;
    for (const vp of o.viewports) {
      const film = async (clockFrozen: boolean): Promise<[Snapshot, Snapshot]> => {
        const s = await snapshot(browser, vp, o.source, null, o.section ? [] : undefined, undefined, clockFrozen);
        const l = s.virtual && !o.section
          ? await snapshot(browser, vp, o.local, sourceHost, undefined, s.frames.length, clockFrozen)
          : await snapshot(browser, vp, o.local, sourceHost, o.section ? [] : s.frames.map((f) => f.y), undefined, clockFrozen);
        return [s, l];
      };
      let src: Snapshot;
      let loc: Snapshot;
      try {
        [src, loc] = await film(freeze);
      } catch (e) {
        if (!(e instanceof FrozenClockStuck)) throw e;
        // Both pages must be filmed the same way: redo this viewport, and the rest, on the live clock.
        freeze = false;
        clockNote = `${e.message}; filmed on the live clock instead`;
        [src, loc] = await film(false);
      }

      // What a visitor sees: viewport frames at the same scroll positions.
      const frameScores: { y: number; mismatch: number; image: string }[] = [];
      for (const [i, f] of src.frames.entries()) {
        const l = loc.frames[i];
        const d = await diffPage.evaluate(inPageDiff, {
          a: `data:image/png;base64,${f.png.toString("base64")}`,
          b: `data:image/png;base64,${l.png.toString("base64")}`,
          pairs: [], band: BAND, worst: 0, scale: vp.width > 1000 ? 0.5 : 1,
        });
        frameScores.push({ y: f.y, mismatch: d.page.mismatch, image: d.sideBySide });
      }
      const framePenalty = frameScores.reduce((n, f) => n + f.mismatch, 0) / Math.max(1, frameScores.length);

      const marked = loc.sections.filter((s) => idOf(s) !== null);
      let note = "";
      const pairs: DiffArgs["pairs"] = [];
      if (marked.length === 0) {
        note = "Local page has no data-clone-section markers; scored as a whole page.";
      } else {
        for (const l of marked) {
          const s = src.sections[idOf(l)! - 1];
          if (s && (!o.section || s.name.startsWith(o.section))) pairs.push({ name: s.name, a: s.box, b: l.box });
        }
        if (o.section && !pairs.length) note = `No local element marked data-clone-section="${o.section}".`;
        const missing = src.sections.filter((s) => !marked.some((l) => idOf(l) === Number(s.name.slice(1, 3))));
        if (missing.length) note = `Not rebuilt or not marked: ${missing.map((s) => s.name).join(", ")}.`;
        if (src.sections.length !== loc.sections.length && !note) note = `Source shows ${src.sections.length} sections here, local marks ${marked.length}.`;
      }

      const diff = await diffPage.evaluate(inPageDiff, {
        a: `data:image/png;base64,${src.png.toString("base64")}`,
        b: `data:image/png;base64,${loc.png.toString("base64")}`,
        pairs, band: BAND, worst: o.worst, scale: vp.width > 1000 ? 0.5 : 1,
      });

      if (src.distorted || loc.distorted) note += " Full-page capture is distorted by viewport-height layout here; trust the frame score.";
      const heightDelta = (loc.height - src.height) / Math.max(1, src.height);
      const pagePenalty = Math.min(1, diff.page.mismatch + Math.min(1, Math.abs(heightDelta)));
      const scored = diff.sections.map((s) => ({ ...s }));
      // Sections that exist in the source but not locally count as fully wrong.
      const unbuilt = o.section ? [] : src.sections.filter((s) => !pairs.some((p) => p.name === s.name));
      let structural = pagePenalty;
      if (o.section) {
        structural = scored.length ? sectionPenalty(scored[0]) : 1;
      } else if (pairs.length) {
        const weight = (name: string): number => src.sections.find((s) => s.name === name)?.box.h ?? 0;
        const total = src.sections.reduce((n, s) => n + s.box.h, 0) || 1;
        structural = Math.min(1, (scored.reduce((n, s) => n + sectionPenalty(s) * weight(s.name), 0) + unbuilt.reduce((n, s) => n + s.box.h, 0)) / total);
      }

      const penalty = o.section ? structural : Math.max(structural, framePenalty);
      const worstFrames = [...frameScores].sort((a, b) => b.mismatch - a.mismatch).slice(0, 2).filter((f) => f.mismatch > 0.03);
      const frameFiles: { y: number; mismatch: number; file?: string }[] = frameScores.map((f) => ({ y: f.y, mismatch: f.mismatch }));
      for (const f of worstFrames) {
        const file = `${vp.name}-frame-y${f.y}.png`;
        await writeFile(join(dir, file), toBuf(f.image));
        frameFiles.find((x) => x.y === f.y)!.file = file;
      }
      const sbsFile = `${vp.name}-side-by-side.png`;
      await writeFile(join(dir, sbsFile), toBuf(diff.sideBySide));
      const crops: { name: string; file: string }[] = [];
      for (const c of diff.crops) {
        const file = `${vp.name}-${fileSafe(c.name)}.png`;
        await writeFile(join(dir, file), toBuf(c.png));
        crops.push({ name: c.name, file });
      }

      const named = src.sections.map((s) => ({ ...s.box, name: s.name }));
      const localLinks = new Set(loc.linkTexts.map((t) => t.toLowerCase()));
      results.push({
        viewport: vp.name,
        penalty,
        structural,
        framePenalty,
        frames: frameFiles,
        pageMismatch: diff.page.mismatch,
        sourceHeight: src.height,
        localHeight: loc.height,
        mode: pairs.length ? "sections" : "page",
        note,
        sections: rankSections(scored).map((s) => ({ ...s, clipped: scored.find((x) => x.name === s.name)?.clipped ?? false })),
        regions: bandsToRegions(diff.page.bands, BAND, 0.15).slice(0, 8).map((r) => ({ ...r, sections: namesAt(r.y0, r.y1, named) })),
        missingText: o.section ? [] : missingLines(src.text, loc.text),
        missingLinks: [...new Set(src.linkTexts)].filter((t) => !localLinks.has(t.toLowerCase())),
        health: {
          consoleErrors: loc.consoleErrors,
          failedRequests: loc.failedRequests,
          brokenImages: loc.health.brokenImages,
          overflowX: loc.health.overflowX,
          hotlinked: loc.hotlinked,
        },
        images: { sideBySide: sbsFile, crops },
      });
      console.log(`  ${o.page}${o.section ? ` ${o.section}` : ""} ${vp.name}: ${pct(1 - penalty)} match (${grade(penalty)})`);
    }
  } finally {
    await diffContext.close();
  }

  const pass = results.every((r) => r.penalty <= o.threshold && (o.section ? true : healthIssues(r) === 0 && r.missingText.length === 0));
  const reportPath = join(dir, "report.md");
  await writeFile(reportPath, renderReport({ ...o, clockNote }, results, pass));
  await writeFile(join(dir, "report.json"), JSON.stringify({ pass, threshold: o.threshold, results }, null, 2));
  if (!o.section) {
    const line = `- ${new Date().toISOString()} ${pass ? "PASS" : "FAIL"} ${results.map((r) => `${r.viewport} ${pct(1 - r.penalty)}`).join(", ")}\n`;
    await appendFile(paths.compareHistory, line);
  }
  return { pass, results, reportPath: rel(reportPath) };
}

