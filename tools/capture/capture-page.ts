// Capture one page at every viewport: full-page screenshot, scroll frames,
// section crops, section outline with element specs, design tokens, and
// pinned scroll scenes. Assets go to the shared collector.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import { clearedPopups, frameStops, fullScreenshot, isVirtualScroll, MAX_HEIGHT, newContext, openAndSettle, PAGE_MAX_HEIGHT, scrollFrames, type Viewport, wheelFrames } from "../shared/browser.ts";
import { clampClip } from "../shared/geometry.ts";
import { pageSlug } from "../shared/naming.ts";
import { inPageDesign, inPageSections, type DesignInfo, type SectionInfo } from "../shared/page-probes.ts";
import { pagePaths, rel, sitePaths } from "../shared/research-paths.ts";
import type { AssetCollector } from "./assets.ts";
import { probeScriptTags, type ScriptCollector } from "./scripts.ts";
import { captureHoverStates, type HoverState } from "./hover-states.ts";
import { captureScenes, type SceneCapture } from "./scroll-scenes.ts";

export interface ViewportCapture {
  name: string;
  width: number;
  height: number; // document height
  fullScreenshot: string; // paths relative to the page research folder
  frames: string[];
  sectionShots: string[];
  distorted: boolean; // full-page image disagrees with document height (vh layout)
  sections: SectionInfo[];
}

export interface PageCapture {
  url: string;
  finalUrl: string;
  site: string;
  page: string;
  capturedAt: string;
  viewports: ViewportCapture[];
  design: Record<string, DesignInfo>; // desktop and mobile
  scenes: SceneCapture[];
  hovers: HoverState[]; // desktop
  problems: string[];
}

/** Tallest single section crop; very tall sections are cut here. */
const SECTION_MAX_HEIGHT = 8000;

/** Viewports that also get design tokens, section crops and scene capture. */
const DETAILED = new Set(["desktop", "mobile"]);

export interface PageOptions {
  sequenceQuality: number; // WebP quality for recorded scene frames
  retina: boolean; // record scene frames at 2x for high-DPI screens
}

export async function capturePage(browser: Browser, url: string, site: string, collectors: { assets: AssetCollector; scripts: ScriptCollector }, viewports: Viewport[], opts: PageOptions): Promise<PageCapture> {
  const { assets, scripts } = collectors;
  const page = pageSlug(url);
  const paths = pagePaths(site, page);
  const s = sitePaths(site);
  for (const dir of [paths.screensFull, paths.screensFrames, paths.screensSections]) await mkdir(dir, { recursive: true });
  const result: PageCapture = { url, finalUrl: url, site, page, capturedAt: new Date().toISOString(), viewports: [], design: {}, scenes: [], hovers: [], problems: [] };
  const local = (p: string): string => p.slice(paths.dir.length + 1);

  for (const vp of viewports) {
    const ctx = await newContext(browser, vp);
    const tab = await ctx.newPage();
    assets.attach(tab);
    scripts.attach(tab, page);
    await openAndSettle(tab, url, vp);
    const popups = clearedPopups(tab);
    if (popups.length) result.problems.push(`${vp.name}: popups were closed before measuring (${popups.join("; ")}). The rebuild may need them too; the scripts list says which service runs them.`);
    result.finalUrl = tab.url();
    scripts.addTags(result.finalUrl, page, await tab.evaluate(probeScriptTags));

    // Order matters: everything a visitor sees is measured first. Full-page
    // screenshots resize the viewport, which some sites react to (switching
    // layouts or turning animation off), so they come last.
    const sections = await tab.evaluate(inPageSections);
    const scrollHeight = await tab.evaluate(() => document.documentElement.scrollHeight);

    const virtual = isVirtualScroll(scrollHeight, vp.height);
    const frames = virtual ? await wheelFrames(tab, vp) : await scrollFrames(tab, frameStops(scrollHeight, vp.height));
    if (virtual) result.problems.push(`${vp.name}: the page scrolls with JavaScript (the document is one screen tall), so the ${frames.length} frames were taken with wheel input. Section crops and the full-page screenshot only show the first screen; build from the frames.`);
    const framePaths: string[] = [];
    for (const [i, f] of frames.entries()) {
      const p = join(paths.screensFrames, `${vp.name}-${String(i + 1).padStart(2, "0")}-y${f.y}.png`);
      await writeFile(p, f.png);
      framePaths.push(local(p));
    }

    if (DETAILED.has(vp.name)) {
      const design = await tab.evaluate(inPageDesign);
      assets.inlineCss.push(...design.inlineCss.map((css) => ({ url: result.finalUrl, css })));
      design.inlineCss = [];
      result.design[vp.name] = design;
      const sceneOpts = { publicDir: s.publicDir, publicUrl: s.publicUrl, pageSlug: page, quality: opts.sequenceQuality };
      if (opts.retina) {
        // Scenes only: a second load at 2x so recorded frames stay sharp on high-DPI screens.
        const hi = await newContext(browser, vp, 2);
        const hiTab = await hi.newPage();
        await openAndSettle(hiTab, url, vp);
        result.scenes.push(...(await captureScenes(hiTab, vp, sceneOpts)));
        await hi.close();
      } else {
        result.scenes.push(...(await captureScenes(tab, vp, sceneOpts)));
      }
      if (vp.name === "desktop") {
        result.hovers = await captureHoverStates(tab);
        await writeFile(paths.sourceHtml, await tab.content());
      }
    }

    // Full-page image and section crops last (see above).
    const shot = await fullScreenshot(tab);
    const fullPath = join(paths.screensFull, `${vp.name}.png`);
    await writeFile(fullPath, shot.png);
    const distorted = Math.abs(shot.imageHeight - Math.min(scrollHeight, MAX_HEIGHT)) > 4;
    if (distorted) {
      result.problems.push(`${vp.name}: the full-page screenshot is ${shot.imageHeight}px tall but the page is ${scrollHeight}px. The layout depends on viewport height (vh units or a pinned scene); trust the scroll frames.`);
    }
    const sectionShots: string[] = [];
    if (DETAILED.has(vp.name)) {
      const page = await tab.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
      for (const sec of sections) {
        // Clipped screenshots work at any depth, so sections below the full-page limit get crops too.
        const clip = sec.box.y < PAGE_MAX_HEIGHT ? clampClip(sec.box, page.w, page.h, SECTION_MAX_HEIGHT) : null;
        if (!clip) continue;
        const p = join(paths.screensSections, `${vp.name}-${sec.name.slice(0, 3)}.png`);
        try {
          await tab.screenshot({ path: p, fullPage: true, animations: "disabled", clip });
        } catch (e) {
          result.problems.push(`${vp.name}: no crop for section ${sec.name}: ${(e as Error).message.split("\n")[0]}`);
          continue;
        }
        sectionShots.push(local(p));
      }
    }

    result.viewports.push({ name: vp.name, width: vp.width, height: scrollHeight, fullScreenshot: local(fullPath), frames: framePaths, sectionShots, distorted, sections });
    await assets.settle();
    await scripts.settle();
    await ctx.close();
    const sceneNote = result.scenes.filter((x) => x.viewport === vp.name).length;
    console.log(`  ${rel(paths.dir)} ${vp.name}: ${sections.length} sections, ${scrollHeight}px tall${sceneNote ? `, ${sceneNote} pinned scene(s)` : ""}`);
  }
  return result;
}

/** Every asset URL a page references, for AssetCollector.fetchMissing. */
export function referencedUrls(c: PageCapture): string[] {
  const out: string[] = [];
  for (const d of Object.values(c.design)) {
    for (const v of d.videos) out.push(v.src, v.poster);
    out.push(...d.backgroundImages, ...d.meta.icons);
    if (d.meta.ogImage) out.push(new URL(d.meta.ogImage, c.finalUrl).href);
  }
  for (const vp of c.viewports) for (const s of vp.sections) for (const img of s.images) out.push(img.src);
  return out.filter(Boolean);
}
