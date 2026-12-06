import { describe, expect, it } from "vitest";
import { parseAttrs, rewriteImgTags, rewritePreloadLinks } from "../../ship/img-tags.ts";

const full = { srcset: "/_img/a-480.webp 480w, /_img/a-960.webp 960w", sizes: "100vw", width: 1200, height: 800, lazy: true };

describe("parseAttrs", () => {
  it("reads quoted, unquoted and bare attributes", () => {
    expect(parseAttrs(` src="a.png" alt='x y' width=10 hidden`)).toEqual([["src", "a.png"], ["alt", "x y"], ["width", "10"], ["hidden", null]]);
  });
});

describe("rewriteImgTags", () => {
  it("adds srcset, sizes, dimensions, lazy loading and async decoding", () => {
    const r = rewriteImgTags(`<p><img src="/a.png" alt="A"></p>`, () => full);
    expect(r.changed).toBe(1);
    expect(r.html).toBe(`<p><img src="/a.png" alt="A" srcset="/_img/a-480.webp 480w, /_img/a-960.webp 960w" sizes="100vw" width="1200" height="800" loading="lazy" decoding="async"></p>`);
  });

  it("keeps what the author set and marks the main image as high priority", () => {
    const r = rewriteImgTags(`<img src="a.png" srcset="x.webp 1x" width="5" height="5" decoding="sync" />`, () => ({ ...full, priority: true }));
    expect(r.html).toBe(`<img src="a.png" srcset="x.webp 1x" width="5" height="5" decoding="sync" fetchpriority="high" />`);
  });

  it("leaves unknown images, images without src and fully specified tags untouched", () => {
    const html = `<img alt="no src"><img src="b.png"><img src="c.png" loading="eager" decoding="async">`;
    const r = rewriteImgTags(html, (src) => (src === "c.png" ? { lazy: true } : undefined));
    expect(r).toEqual({ html, changed: 0 });
  });

  it("escapes attribute values", () => {
    expect(rewriteImgTags(`<img src="a">`, () => ({ sizes: `x"&y` })).html).toBe(`<img src="a" sizes="x&quot;&amp;y" decoding="async">`);
  });
});

describe("rewritePreloadLinks", () => {
  const lookup = (href: string) => (href === "/a.png" ? { srcset: "/_img/a-480.webp 480w", sizes: "100vw" } : href === "/b.png" ? { srcset: "/_img/b.webp 1w" } : undefined);

  it("adds imagesrcset and imagesizes to image preloads it knows", () => {
    const r = rewritePreloadLinks(`<link rel="preload" as="image" href="/a.png"/><link rel="preload" href="/b.png" as="image">`, lookup);
    expect(r.changed).toBe(2);
    expect(r.html).toBe(`<link rel="preload" as="image" href="/a.png" imagesrcset="/_img/a-480.webp 480w" imagesizes="100vw"/><link rel="preload" href="/b.png" as="image" imagesrcset="/_img/b.webp 1w">`);
  });

  it("leaves other links, unknown images and already-responsive preloads alone", () => {
    const html = `<link rel="stylesheet" href="/a.png"><link rel="preload" as="style" href="/a.png"><link rel="preload" as="image" href="/c.png"><link rel="preload" as="image" href="/a.png" imagesrcset="x 1w"><link rel="preload" as="image">`;
    expect(rewritePreloadLinks(html, lookup)).toEqual({ html, changed: 0 });
  });
});
