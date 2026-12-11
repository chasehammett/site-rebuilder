import { describe, expect, it } from "vitest";
import { assetFileName, fileSafe, fitName, fitPath, localRoute, pageSlug, sectionComponentName, siteSlug } from "../../shared/naming.ts";
import { localUrlFor } from "../../shared/local-url.ts";

describe("siteSlug", () => {
  it("drops www and punctuation", () => {
    expect(siteSlug("https://www.HarborPine.com/about?x=1")).toBe("harborpine-com");
    expect(siteSlug("http://localhost:3000/")).toBe("localhost");
  });
});

describe("pageSlug", () => {
  it.each([
    ["https://a.com/", "home"],
    ["https://a.com/index.html", "index"],
    ["https://a.com/services/websites/", "services-websites"],
    ["https://a.com/About-Us.php", "about-us"],
    ["https://a.com/caf%C3%A9", "cafe"],
  ])("%s -> %s", (url, slug) => {
    expect(pageSlug(url)).toBe(slug);
  });
});

describe("localRoute", () => {
  it.each([
    ["https://a.com/", "/"],
    ["https://a.com/about", "/about/"],
    ["https://a.com/about/", "/about/"],
    ["https://a.com/index.html", "/"],
    ["https://a.com/team.html", "/team/"],
  ])("%s -> %s", (url, route) => {
    expect(localRoute(url)).toBe(route);
  });
});

describe("localUrlFor", () => {
  it("joins a route onto the rebuild origin", () => {
    expect(localUrlFor("http://localhost:3000", "/about/")).toBe("http://localhost:3000/about/");
    expect(localUrlFor("http://localhost:3000/", "/")).toBe("http://localhost:3000/");
  });
});

describe("sectionComponentName", () => {
  it("makes a PascalCase name from the section label", () => {
    expect(sectionComponentName("s02 Good ideas. Made real.")).toBe("S02GoodIdeasMade");
    expect(sectionComponentName("s01 header.theme-header")).toBe("S01HeaderThemeHeader");
    expect(sectionComponentName("!!!")).toBe("Section");
    expect(sectionComponentName("s02 Crème brûlée")).toBe("S02CremeBrulee");
  });
});

describe("fileSafe", () => {
  it("lowercases, dashes and trims", () => {
    expect(fileSafe("s03 What do you want?")).toBe("s03-what-do-you-want");
    expect(fileSafe("abc def ghi", 5)).toBe("abc-d");
    expect(fileSafe("abcd efgh", 5)).toBe("abcd");
    expect(fileSafe("s02 Crème brûlée")).toBe("s02-creme-brulee");
  });
});

describe("assetFileName", () => {
  it("keeps a readable basename and uses the sniffed extension", () => {
    expect(assetFileName("https://cdn.x.com/img/Hero%20Shot.PNG?w=800", "avif", "abcdef1234", new Set())).toBe("hero-shot.avif");
  });

  it("prefixes the parent folder on collision, then a hash, then the full hash", () => {
    const taken = new Set<string>();
    expect(assetFileName("https://a.com/desktop/frame-1.webp", "webp", "aaaaaaaaaa", taken)).toBe("frame-1.webp");
    expect(assetFileName("https://a.com/mobile/frame-1.webp", "webp", "bbbbbbbbbb", taken)).toBe("mobile-frame-1.webp");
    expect(assetFileName("https://b.com/mobile/frame-1.webp", "webp", "cccccccccc", taken)).toBe("frame-1-cccccccc.webp");
    expect(assetFileName("https://c.com/mobile/frame-1.webp", "webp", "cccccccccc", taken)).toBe("frame-1-cccccccccc.webp");
  });

  it("uses a hash when there is no parent folder", () => {
    const taken = new Set<string>(["logo.svg"]);
    expect(assetFileName("https://a.com/logo.svg", "svg", "1234567890", taken)).toBe("logo-12345678.svg");
  });

  it("falls back to 'asset' when the URL has no basename", () => {
    expect(assetFileName("https://a.com/", "png", "ffff", new Set())).toBe("asset.png");
  });
});

describe("fitName and fitPath", () => {
  it("keeps normal names and shortens over-long ones, keeping the extension", () => {
    expect(fitName("app.min.js")).toBe("app.min.js");
    const long = `${"x".repeat(400)}.gif`;
    const short = fitName(long);
    expect(Buffer.byteLength(short)).toBeLessThanOrEqual(150);
    expect(short).toMatch(/^x{60}-[0-9a-f]{12}\.gif$/);
    expect(fitName(`${"y".repeat(400)}.gif`)).not.toBe(short);
  });

  it("shortens each segment of a path", () => {
    expect(fitPath(`a.com/ddm/${"z".repeat(300)}`).split("/").map((s) => s.length)).toEqual([5, 3, 73]);
  });
});
