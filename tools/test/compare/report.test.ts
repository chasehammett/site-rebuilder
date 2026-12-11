import { describe, expect, it } from "vitest";
import type { CompareOptions, ViewportResult } from "../../compare/compare-page.ts";
import { healthIssues, renderReport, renderSiteSummary } from "../../compare/compare-report.ts";

const OPTS: CompareOptions = { site: "s", page: "home", source: "https://a.org/", local: "http://localhost:3000/", viewports: [], threshold: 0.1, worst: 3 };

function result(overrides: Partial<ViewportResult> = {}): ViewportResult {
  return {
    viewport: "desktop", penalty: 0.05, structural: 0.02, framePenalty: 0.05,
    frames: [{ y: 0, mismatch: 0.01 }, { y: 900, mismatch: 0.2, file: "desktop-frame-y900.png" }],
    pageMismatch: 0.02, sourceHeight: 2000, localHeight: 1990, mode: "sections", note: "",
    sections: [{ name: "s02 Hero", mismatch: 0.2, heightDelta: -0.1, clipped: false }, { name: "s01 Header", mismatch: 0, heightDelta: 0, clipped: false }],
    regions: [{ y0: 100, y1: 300, ratio: 0.3, sections: ["s02 Hero"] }],
    missingText: [], missingLinks: [],
    health: { consoleErrors: [], failedRequests: [], brokenImages: [], overflowX: 0, hotlinked: [] },
    images: { sideBySide: "desktop-side-by-side.png", crops: [{ name: "s02 Hero", file: "desktop-s02-hero.png" }] },
    ...overrides,
  };
}

describe("healthIssues", () => {
  it("counts every health problem, with sideways scroll as one", () => {
    expect(healthIssues(result())).toBe(0);
    expect(healthIssues(result({ health: { consoleErrors: ["e"], failedRequests: ["f"], brokenImages: ["b"], overflowX: 12, hotlinked: ["h"] } }))).toBe(5);
  });
});

describe("renderReport", () => {
  it("summarises viewports and ranks the worst sections with their images", () => {
    const md = renderReport(OPTS, [result()], false);
    expect(md).toContain("**Clock**: live (--live-clock)");
    expect(renderReport({ ...OPTS, freeze: true }, [result()], false)).toContain("**Clock**: frozen.");
    expect(renderReport({ ...OPTS, freeze: true, clockNote: "page stopped responding on the frozen clock (pausing); filmed on the live clock instead" }, [result()], false))
      .toContain("**Clock**: live. The frozen clock was tried first, but page stopped responding on the frozen clock (pausing); filmed on the live clock instead.");
    expect(md).toContain("# Compare: FAIL");
    expect(md).toContain("| desktop | 95.0% | close | 98.0% | 95.0% | sections | 2000 -> 1990 | 0 | 0 |");
    expect(md).toContain("| desktop | s02 Hero | 20.0% | -10.0% | broken | desktop-s02-hero.png |");
    expect(md).not.toContain("s01 Header | 0.0%");
    expect(md).toContain("| y=900 | 20.0% | desktop-frame-y900.png |");
  });

  it("lists drift regions in page mode, plus health, copy and links", () => {
    const md = renderReport(OPTS, [result({
      mode: "page", note: "No markers.", sections: [],
      health: { consoleErrors: ["TypeError"], failedRequests: [], brokenImages: [], overflowX: 8, hotlinked: ["https://a.org/x.png"] },
      missingText: ["Call us"], missingLinks: ["Book now"],
    })], false);
    expect(md).toContain("| 100-300 | 30.0% | s02 Hero |");
    expect(md).toContain("- console error: TypeError");
    expect(md).toContain("- page scrolls sideways by 8px");
    expect(md).toContain("- loads from the source site instead of a local copy: https://a.org/x.png");
    expect(md).toContain("- Call us");
    expect(md).toContain("Link labels missing: Book now");
    expect(md).toContain("No markers.");
  });
});

describe("renderSiteSummary", () => {
  it("shows one row per page with per-viewport scores and errors", () => {
    const md = renderSiteSummary("s", "http://localhost:3000", 0.1, [
      { page: "home", route: "/", result: { pass: true, results: [result({ penalty: 0.04 })], reportPath: "r.md" } },
      { page: "about", route: "/about/", result: null, error: "Could not load" },
    ]);
    expect(md).toContain("# Compare summary: s FAIL");
    expect(md).toContain("| home | / | PASS | 96.0% | r.md |");
    expect(md).toContain("| about | /about/ | ERROR: Could not load |  |  |");
  });

  it("handles a run where no page loaded", () => {
    expect(renderSiteSummary("s", "x", 0.1, [{ page: "home", route: "/", result: null, error: "down" }])).toContain("| home | / | ERROR: down |  |");
  });
});
