import { describe, expect, it } from "vitest";
import { densitiesFor, planImage, RESIZABLE, sizesAttr, variantName, variantWidths } from "../../ship/responsive.ts";

const at = (viewportWidth: number, renderedWidth: number, top = 0, viewportHeight = 900) => ({ viewportWidth, viewportHeight, renderedWidth, top });

describe("variantWidths", () => {
  it("sorts and caps target widths at the natural width", () => {
    expect(variantWidths([1304, 350, 700], 2560)).toEqual([350, 700, 1304]);
    expect(variantWidths([652, 1304], 800)).toEqual([652, 800]);
  });

  it("merges near-duplicates, keeping the larger, and skips tiny or empty widths", () => {
    expect(variantWidths([600, 640, 1280], 4000)).toEqual([640, 1280]);
    expect(variantWidths([0, 8, 16], 100)).toEqual([16]);
    expect(variantWidths([], 100)).toEqual([]);
  });
});

describe("planImage widths", () => {
  it("covers 3x phones and 2x desktops", () => {
    // sizes says 92vw (359px slot), so a 3x phone needs 1077px and must not fall through to the 2136px file.
    expect(planImage([at(390, 358), at(1440, 1068)], 4000).widths).toEqual([359, 718, 1077, 2136]);
    expect(densitiesFor(390)).toEqual([1, 2, 3]);
    expect(densitiesFor(1440)).toEqual([1, 2]);
  });
});

describe("sizesAttr", () => {
  it("uses vw on small screens and px on large ones", () => {
    expect(sizesAttr([at(390, 350), at(1440, 652)])).toBe("(max-width: 800px) 90vw, 652px");
  });

  it("falls back sensibly with one kind of measurement or none", () => {
    expect(sizesAttr([at(390, 390)])).toBe("100vw");
    expect(sizesAttr([at(1440, 652)])).toBe("652px");
    expect(sizesAttr([])).toBe("100vw");
  });
});

describe("planImage", () => {
  it("is lazy only when below the first screen at every viewport", () => {
    expect(planImage([at(390, 350, 1200, 844), at(1440, 652, 1000)], 2000).lazy).toBe(true);
    expect(planImage([at(390, 350, 200, 844), at(1440, 652, 1000)], 2000).lazy).toBe(false);
    expect(planImage([], 2000)).toEqual({ widths: [], sizes: "100vw", lazy: false });
  });
});

describe("variantName", () => {
  it("names variants by content hash and width", () => {
    expect(variantName("/sites/a/hero.png", "3f2a1c9bdeadbeef", 960)).toBe("hero.3f2a1c9b-960.webp");
    expect(variantName("noext", "12345678", 10)).toBe("noext.12345678-10.webp");
  });

  it("only resizes raster formats", () => {
    expect(["a.png", "b.JPG", "c.jpeg", "d.webp", "e.avif"].every((f) => RESIZABLE.test(f))).toBe(true);
    expect(["a.svg", "b.gif", "c.ico"].some((f) => RESIZABLE.test(f))).toBe(false);
  });
});
