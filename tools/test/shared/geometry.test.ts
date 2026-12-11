import { describe, expect, it } from "vitest";
import { isVirtualScroll } from "../../shared/browser.ts";
import { namesAt, scrollStops } from "../../shared/geometry.ts";

describe("namesAt", () => {
  it("names the sections overlapping a span", () => {
    const sections = [
      { name: "s01 Header", x: 0, y: 0, w: 100, h: 80 },
      { name: "s02 Hero", x: 0, y: 80, w: 100, h: 500 },
      { name: "s03 Footer", x: 0, y: 580, w: 100, h: 200 },
    ];
    expect(namesAt(50, 100, sections)).toEqual(["s01 Header", "s02 Hero"]);
    expect(namesAt(800, 900, sections)).toEqual([]);
  });
});

describe("scrollStops", () => {
  it("steps one viewport at a time and ends at the bottom", () => {
    expect(scrollStops(2500, 900, 16, 12000)).toEqual([0, 900, 1600]);
  });

  it("returns a single stop for a page shorter than the viewport", () => {
    expect(scrollStops(500, 900, 16, 12000)).toEqual([0]);
  });

  it("spreads frames evenly over the whole page when there are more screens than frames", () => {
    expect(scrollStops(100000, 1000, 4, 12000)).toEqual([0, 3667, 7333, 11000]);
    // A 29,000px page with a 900px screen and 32 frames reaches the very bottom.
    const stops = scrollStops(29000, 900, 32, 60000);
    expect(stops).toHaveLength(32);
    expect(stops.at(-1)).toBe(28100);
  });

  it("uses exactly one frame per screen when the budget allows", () => {
    expect(scrollStops(4600, 1000, 5, 60000)).toEqual([0, 1000, 2000, 3000, 3600]);
  });
});

describe("isVirtualScroll", () => {
  it("spots pages that are one screen tall", () => {
    expect(isVirtualScroll(844, 844)).toBe(true);
    expect(isVirtualScroll(845, 844)).toBe(true);
    expect(isVirtualScroll(2000, 844)).toBe(false);
  });
});
