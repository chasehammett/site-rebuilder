import { describe, expect, it } from "vitest";
import { headerPatternMatches, parseHeadersFile, parseRedirectsFile, redirectStub, renderHeadersFile, renderRedirectsFile, renderVercelJson, stubPath } from "../../ship/hosting-config.ts";
import { redirectsFor } from "../../ship/redirects.ts";

describe("redirectsFor", () => {
  it("redirects only pages whose path really changed, plus extras", () => {
    const pages = [
      { url: "https://a.org/", route: "/" },
      { url: "https://a.org/about", route: "/about/" },
      { url: "https://a.org/index.html", route: "/" },
      { url: "https://a.org/team.php", route: "/team/" },
      { url: "https://a.org/caf%C3%A9.html", route: "/cafe/" },
    ];
    expect(redirectsFor(pages, [{ from: "/old-blog", to: "/news/" }, { from: "/x/", to: "/x" }])).toEqual([
      { from: "/café.html", to: "/cafe/" },
      { from: "/old-blog", to: "/news/" },
      { from: "/team.php", to: "/team/" },
    ]);
  });
});

describe("hosting files", () => {
  const redirects = [{ from: "/team.php", to: "/team/" }];

  it("writes vercel.json with redirects, security headers and immutable caching", () => {
    const json = JSON.parse(renderVercelJson(redirects));
    expect(json.redirects).toEqual([{ source: "/team.php", destination: "/team/", permanent: true }]);
    expect(json.headers[0].headers.map((h: { key: string }) => h.key)).toContain("Strict-Transport-Security");
    expect(json.headers[1]).toEqual({ source: "/_next/static/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] });
  });

  it("writes Netlify/Cloudflare _headers and _redirects", () => {
    expect(renderHeadersFile()).toMatch(/^\/\*\n {2}Strict-Transport-Security: max-age=63072000; includeSubDomains\n/);
    expect(renderHeadersFile()).toContain("/_img/*\n  Cache-Control: public, max-age=31536000, immutable");
    expect(renderRedirectsFile(redirects)).toBe("/team.php /team/ 301\n");
    expect(renderRedirectsFile([])).toBe("");
  });

  it("writes redirect stubs at the old paths", () => {
    expect(stubPath("/team.php")).toBe("team.php");
    expect(stubPath("/old-blog/")).toBe("old-blog/index.html");
    const stub = redirectStub('/a"<b>/');
    expect(stub).toContain('<meta http-equiv="refresh" content="0; url=/a&quot;&lt;b>/">');
    expect(stub).toContain('<link rel="canonical" href="/a&quot;&lt;b>/">');
  });
});

describe("reading hosting files back", () => {
  it("round-trips _headers and matches its patterns", () => {
    const rules = parseHeadersFile(renderHeadersFile() + "\n# comment\n  orphan: ignored-before-rule-is-fine\n/x\n  bad-line\n");
    expect(rules[0].pattern).toBe("/*");
    expect(rules[0].headers[0]).toEqual(["Strict-Transport-Security", "max-age=63072000; includeSubDomains"]);
    expect(rules.at(-1)).toEqual({ pattern: "/x", headers: [] });
    expect(parseHeadersFile("  leading: header\n")).toEqual([]);
    expect(headerPatternMatches("/_img/*", "/_img/a.webp")).toBe(true);
    expect(headerPatternMatches("/about/", "/about/")).toBe(true);
    expect(headerPatternMatches("/about/", "/")).toBe(false);
  });

  it("round-trips _redirects", () => {
    expect(parseRedirectsFile("# moved\n/a.php /a/ 301\n/b /c\nbroken\n")).toEqual([
      { from: "/a.php", to: "/a/", status: 301 },
      { from: "/b", to: "/c", status: 301 },
    ]);
  });
});
