import { describe, expect, it } from "vitest";
import { extractLinks, findBrokenLinks, resolveLink, servedBy } from "../../ship/link-check.ts";

describe("extractLinks", () => {
  it("finds same-site href, src and srcset entries and skips external and special links", () => {
    const html = `<a href="/about/">a</a><a href='contact'>c</a><img src="img/a.png" srcset="/_img/a-480.webp 480w, /_img/a-960.webp 960w">
      <a href="#top">t</a><a href="mailto:x@y.z">m</a><a href="https://other.com/">o</a><script src="//cdn.x/a.js"></script><a href="tel:1">t</a>`;
    expect(extractLinks(html)).toEqual(["/about/", "contact", "img/a.png", "/_img/a-480.webp", "/_img/a-960.webp"]);
  });
});

describe("resolveLink and servedBy", () => {
  it("resolves relative links against the page's file and drops query and hash", () => {
    expect(resolveLink("about/index.html", "../css/a.css?v=2#x")).toBe("/css/a.css");
    expect(resolveLink("index.html", "caf%C3%A9/")).toBe("/café/");
  });

  it("serves a path by file, index.html or .html twin", () => {
    const files = new Set(["index.html", "about/index.html", "team.html", "css/a.css"]);
    expect(["/", "/about", "/about/", "/team", "/css/a.css"].every((p) => servedBy(p, files))).toBe(true);
    expect(servedBy("/missing", files)).toBe(false);
  });
});

describe("findBrokenLinks", () => {
  it("reports links no file or redirect serves", () => {
    const pages = new Map([["index.html", `<a href="/about/">a</a><a href="/gone/">g</a><a href="/team.php">t</a><script defer src="/_vercel/insights/script.js"></script>`]]);
    const files = new Set(["index.html", "about/index.html"]);
    expect(findBrokenLinks(pages, files, new Set(["/team.php"]))).toEqual([{ file: "index.html", link: "/gone/" }]);
    expect(findBrokenLinks(pages, files)).toHaveLength(2);
  });
});
