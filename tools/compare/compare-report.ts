// Markdown for compare results: per page, and a summary across pages.

import { mdTable, pct } from "../shared/markdown.ts";
import type { CompareOptions, PageResult, ViewportResult } from "./compare-page.ts";
import { grade, sectionPenalty } from "./scoring.ts";

export function healthIssues(r: ViewportResult): number {
  const h = r.health;
  return h.consoleErrors.length + h.failedRequests.length + h.brokenImages.length + h.hotlinked.length + (h.overflowX > 0 ? 1 : 0);
}

export function renderReport(o: CompareOptions, results: ViewportResult[], pass: boolean): string {
  const out: string[] = [];
  out.push(`# Compare: ${pass ? "PASS" : "FAIL"}`, "");
  out.push(`Source ${o.source} vs local ${o.local}. Pass needs every viewport at or above ${pct(1 - o.threshold)} match on both scores, no health issues, and no missing copy.`, "");
  out.push("- **Layout score**: section by section (or whole page) over the full-page capture, counting height errors.");
  out.push("- **Visitor score**: viewport frames at the same scroll positions, i.e. what someone scrolling actually sees.");
  out.push(o.clockNote
    ? `- **Clock**: live. The frozen clock was tried first, but ${o.clockNote}.`
    : o.freeze
    ? "- **Clock**: frozen. Both pages were filmed at the same moment with the same random numbers and videos on the same frame, so live animation does not count as a difference."
    : "- **Clock**: live (--live-clock). Animations were filmed in real time and can differ between the two pages even when nothing is wrong.", "");
  out.push(mdTable(["Viewport", "Match", "Grade", "Layout score", "Visitor score", "Scored by", "Height source -> local", "Health issues", "Missing lines"],
    results.map((r) => [r.viewport, pct(1 - r.penalty), grade(r.penalty), pct(1 - r.structural), pct(1 - r.framePenalty), r.mode, `${r.sourceHeight} -> ${r.localHeight}`, healthIssues(r), r.missingText.length])));

  const worst = results.flatMap((r) => r.sections.map((s) => ({ vp: r.viewport, s, crop: r.images.crops.find((c) => c.name === s.name)?.file })))
    .filter((x) => sectionPenalty(x.s) > 0.03)
    .sort((a, b) => sectionPenalty(b.s) - sectionPenalty(a.s));
  if (worst.length) {
    out.push("## Fix next (worst sections first)", "");
    out.push(mdTable(["Viewport", "Section", "Pixel diff", "Height off by", "Grade", "Look at"],
      worst.slice(0, 15).map((x) => [x.vp, x.s.name, pct(x.s.mismatch), pct(x.s.heightDelta), grade(sectionPenalty(x.s)), x.crop ?? ""])));
    out.push("Each image is source | local | diff (red = different pixels). Fix height errors first: they shift everything below.", "");
  }

  for (const r of results) {
    out.push(`## ${r.viewport}`, "");
    out.push(`Side by side: \`${r.images.sideBySide}\` (source | local | diff).${r.note ? ` ${r.note}` : ""}`, "");
    const badFrames = r.frames.filter((f) => f.mismatch > 0.03);
    if (badFrames.length) out.push(mdTable(["Scroll position", "Frame diff", "Image"], badFrames.map((f) => [`y=${f.y}`, pct(f.mismatch), f.file ?? ""])));
    if (r.mode === "page" && r.regions.length) {
      out.push(mdTable(["Rows (px)", "Diff", "Source sections there"], r.regions.map((g) => [`${g.y0}-${g.y1}`, pct(g.ratio), g.sections.join(", ")])));
    }
    const h = r.health;
    const issues: string[] = [
      ...h.consoleErrors.map((e) => `console error: ${e}`),
      ...h.failedRequests.map((e) => `failed request: ${e}`),
      ...h.brokenImages.map((e) => `broken image: ${e}`),
      ...h.hotlinked.map((e) => `loads from the source site instead of a local copy: ${e}`),
      ...(h.overflowX > 0 ? [`page scrolls sideways by ${h.overflowX}px`] : []),
    ];
    if (issues.length) out.push("Health:", ...issues.slice(0, 20).map((i) => `- ${i}`), "");
    if (r.missingText.length) out.push("Copy in the source but not in the rebuild:", ...r.missingText.slice(0, 25).map((t) => `- ${t}`), "");
    if (r.missingLinks.length) out.push(`Link labels missing: ${r.missingLinks.slice(0, 20).join(" · ")}`, "");
  }
  return out.join("\n");
}

export interface SiteRow {
  page: string;
  route: string;
  result: PageResult | null; // null when the local route could not be loaded
  error?: string;
}

/** One table across every page: the first thing to read after `compare --all`. */
export function renderSiteSummary(site: string, local: string, threshold: number, rows: SiteRow[]): string {
  const pass = rows.every((r) => r.result?.pass);
  const out = [`# Compare summary: ${site} ${pass ? "PASS" : "FAIL"}`, "", `Rebuild at ${local}. Pass needs every page at or above ${pct(1 - threshold)} on every viewport.`, ""];
  const vps = rows.find((r) => r.result)?.result?.results.map((v) => v.viewport) ?? [];
  out.push(mdTable(["Page", "Route", "Result", ...vps, "Report"], rows.map((r) => [
    r.page, r.route, r.result ? (r.result.pass ? "PASS" : "FAIL") : `ERROR: ${r.error}`,
    ...vps.map((v) => {
      const x = r.result?.results.find((y) => y.viewport === v);
      return x ? pct(1 - x.penalty) : "";
    }),
    r.result?.reportPath ?? "",
  ])));
  return out.join("\n");
}
