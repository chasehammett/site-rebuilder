import { describe, expect, it } from "vitest";
import { brandOf, cdnHosts, isJsonp, extensionFor, externalPath, isText, mirrorPath, rebaseRootRelative, rewriteHosts, rewriteOrigins, stripIntegrity } from "../../mirror/mirror-paths.ts";

const ORIGIN = "https://www.shop.org";

describe("mirrorPath", () => {
  it.each([
    ["https://www.shop.org/", true, "index.html"],
    ["https://shop.org/about", true, "about/index.html"],
    ["https://www.shop.org/about/", true, "about/index.html"],
    ["https://www.shop.org/brand/app.js?v=3", false, "brand/app.js"],
    ["https://www.shop.org/api/items", false, "api/items"],
    ["https://www.shop.org/page.html", true, "page.html"],
    ["https://www.shop.org/a%20b.png", false, "a b.png"],
  ])("%s -> %s", (url, doc, path) => {
    expect(mirrorPath(url, ORIGIN, doc)).toBe(path);
  });

  it("refuses other sites, non-http and path traversal", () => {
    expect(mirrorPath("https://cdn.other.com/x.js", ORIGIN, false)).toBeNull();
    expect(mirrorPath("data:image/png;base64,AA", ORIGIN, false)).toBeNull();
    // The URL parser collapses encoded ".." before we see it, so this stays inside the mirror.
    expect(mirrorPath("https://www.shop.org/a/%2e%2e/%2e%2e/etc", ORIGIN, false)).toBe("etc");
    expect(mirrorPath("not a url", ORIGIN, false)).toBeNull();
  });

  it("gives extensionless files an extension from their type, so a URL can be a file and a folder", () => {
    expect(mirrorPath("https://www.shop.org/wss/fonts?families=SF", ORIGIN, false, "text/css; charset=utf-8")).toBe("wss/fonts.__file.css");
    expect(mirrorPath("https://www.shop.org/wss/fonts/sf.woff2", ORIGIN, false, "font/woff2")).toBe("wss/fonts/sf.woff2");
    expect(mirrorPath("https://www.shop.org/api/items", ORIGIN, false, "application/json")).toBe("api/items.__file.json");
    expect(mirrorPath("https://www.shop.org/about", ORIGIN, true, "text/html")).toBe("about/index.html");
  });

  it("skips files whose path segment is too long to be a file name", () => {
    expect(mirrorPath(`https://www.shop.org/metrics/ddm/activity/src=1;${"a=b;".repeat(80)}`, ORIGIN, false, "image/gif")).toBeNull();
  });

  it("maps content types to extensions", () => {
    expect(["text/css", "application/javascript", "application/ld+json", "image/jpeg", "image/x-icon", "video/quicktime", "font/woff2", "text/plain", "application/octet-stream", ""].map(extensionFor))
      .toEqual(["css", "js", "json", "jpg", "icon", "mov", "woff2", "txt", "bin", "bin"]);
  });
});

describe("isText", () => {
  it("recognises text by extension or content type", () => {
    expect(isText("a/app.js")).toBe(true);
    expect(isText("data", "application/json; charset=utf-8")).toBe(true);
    expect(isText("frames.bin", "application/octet-stream")).toBe(false);
  });
});

describe("rewriteOrigins", () => {
  it("points links to the site at the mirror origin and leaves other sites alone", () => {
    const html = `<a href="https://www.shop.org/about">a</a> <img src="//shop.org/i.png"> url(http://www.shop.org/f.woff2) "https://www.shop.org" {"u":"https:\\/\\/www.shop.org\\/x"} https://www.shop.org.evil.com/x https://cdn.other.com/x.js`;
    expect(rewriteOrigins(html, ORIGIN)).toBe(`<a href="__MIRROR_ORIGIN__/about">a</a> <img src="__MIRROR_ORIGIN__/i.png"> url(__MIRROR_ORIGIN__/f.woff2) "__MIRROR_ORIGIN__" {"u":"__MIRROR_ORIGIN__\\/x"} https://www.shop.org.evil.com/x https://cdn.other.com/x.js`);
  });
});

describe("site CDNs", () => {
  it("finds the brand name of a domain", () => {
    expect(brandOf("https://www.stripe.com")).toBe("stripe");
    expect(brandOf("https://shop.example.co.uk")).toBe("example");
    expect(brandOf("https://linear.app")).toBe("linear");
  });

  it("copies hosts that serve design files or carry the brand, never trackers", () => {
    const responses = [
      { url: "https://b.stripecdn.com/a.js", type: "script" },
      { url: "https://fonts.gstatic.com/s/inter.woff2", type: "font" },
      { url: "https://fonts.googleapis.com/css2?family=Inter", type: "stylesheet" },
      { url: "https://www.google-analytics.com/g/collect", type: "image" },
      { url: "https://googletagmanager.com/gtag/js", type: "script" },
      { url: "https://cdn.example-widgets.com/w.js", type: "script" },
      { url: "https://stripe.com/x.js", type: "script" },
      { url: "not a url", type: "script" },
    ];
    expect(cdnHosts(responses, "https://stripe.com")).toEqual(["b.stripecdn.com", "fonts.googleapis.com", "fonts.gstatic.com"]);
  });

  it("stores CDN files under _ext/<host>", () => {
    expect(externalPath("https://b.stripecdn.com/mkt/a.js?v=1")).toBe("_ext/b.stripecdn.com/mkt/a.js");
    expect(externalPath("https://fonts.googleapis.com/css2?family=Inter", "text/css")).toBe("_ext/fonts.googleapis.com/css2.__file.css");
    expect(externalPath("ftp://x.com/a")).toBeNull();
  });

  it("rewrites plain, protocol-relative and JSON-escaped references", () => {
    const text = `<script src="https://b.stripecdn.com/a.js"></script> url(//b.stripecdn.com/f.woff2) {"assetPrefix":"https:\\/\\/b.stripecdn.com\\/mkt"} https://b.stripecdn.com.evil.com/x`;
    expect(rewriteHosts(text, ["b.stripecdn.com"])).toBe(`<script src="__MIRROR_ORIGIN__/_ext/b.stripecdn.com/a.js"></script> url(__MIRROR_ORIGIN__/_ext/b.stripecdn.com/f.woff2) {"assetPrefix":"__MIRROR_ORIGIN__\\/_ext\\/b.stripecdn.com\\/mkt"} https://b.stripecdn.com.evil.com/x`);
  });

  it("rebases root-relative paths in a CDN stylesheet onto that CDN", () => {
    const css = `@font-face{src:url(/static/a.woff2)} .b{background:url("/img/b.png")} .c{background:url(//other.com/c.png)} @import "/base.css"; .d{background:url(rel.png)}`;
    expect(rebaseRootRelative(css, "b.cdn.com")).toBe(`@font-face{src:url(/_ext/b.cdn.com/static/a.woff2)} .b{background:url("/_ext/b.cdn.com/img/b.png")} .c{background:url(//other.com/c.png)} @import "/_ext/b.cdn.com/base.css"; .d{background:url(rel.png)}`);
  });

  it("strips integrity hashes", () => {
    expect(stripIntegrity(`<script src="/a.js" integrity="sha384-abc" crossorigin></script><link integrity='x' href="/b.css">`)).toBe(`<script src="/a.js" crossorigin></script><link href="/b.css">`);
  });
});

describe("isJsonp", () => {
  it("spots JSONP requests by their callback parameter", () => {
    expect(isJsonp("https://go.webflow.com/index.php/form/getForm?munchkinId=1&form=2&callback=jQuery3710_1796990557223")).toBe(true);
    expect(isJsonp("https://api.x.com/a?jsonp=cb_12")).toBe(true);
    expect(isJsonp("https://api.x.com/a?cb=1234")).toBe(false); // a cache-buster number, not a function name
    expect(isJsonp("https://cdn.x.com/app.js?v=2")).toBe(false);
    expect(isJsonp("not a url")).toBe(false);
  });
});
