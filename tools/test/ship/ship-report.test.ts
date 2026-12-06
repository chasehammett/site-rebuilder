import { describe, expect, it } from "vitest";
import { injectReload } from "../../export/static-server.ts";
import { kb, renderShipReport, type ShipReport } from "../../ship/ship-report.ts";

const base: ShipReport = { dir: "out", images: null, redirects: [], hostingFiles: [{ file: "_headers", written: true }, { file: "vercel.json", written: false }], stubs: [], seoFiles: [], broken: [] };

describe("renderShipReport", () => {
  it("reports a clean run", () => {
    const md = renderShipReport(base);
    expect(md).toContain("**PASS: no broken internal links.**");
    expect(md).toContain("Skipped (--no-images).");
    expect(md).toContain("None needed");
    expect(md).toContain("- `_headers`: written");
    expect(md).toContain("- `vercel.json`: kept yours");
  });

  it("lists images, redirects, fallback pages and broken links", () => {
    const md = renderShipReport({
      ...base,
      images: {
        pagesChanged: 1, tagsChanged: 2, encoded: 1, payloadsChanged: 3,
        images: [
          { path: "/a.png", originalBytes: 300_000, variants: [{ width: 390, bytes: 20_480, file: "/_img/a-390.webp" }] },
          { path: "/b.svg", originalBytes: 900, variants: [], skipped: "not a raster image" },
        ],
      },
      redirects: [{ from: "/team.php", to: "/team/" }],
      stubs: ["team.php"],
      seoFiles: ["robots.txt"],
      broken: [{ file: "index.html", link: "/gone/" }],
    });
    expect(md).toContain("**FAIL: 1 broken internal link(s).**");
    expect(md).toContain("1 of 2 image(s) got responsive WebP versions; 2 <img> tag(s) on 1 page(s) updated, plus 3 Next.js navigation payload(s); 1 version(s) encoded");
    expect(md).toContain("| `/a.png` | 293 KB | 390w 20 KB |");
    expect(md).toContain("| `/b.svg` | 900 B | none: not a raster image |");
    expect(md).toContain("- `/team.php` -> `/team/`");
    expect(md).toContain("Fallback pages written for hosts that ignore redirect files: `team.php`.");
    expect(md).toContain("| `index.html` | `/gone/` |");
    expect(md).toContain("- `robots.txt`: written");
  });

  it("says when there were no images and formats sizes", () => {
    expect(renderShipReport({ ...base, images: { pagesChanged: 0, tagsChanged: 0, encoded: 0, payloadsChanged: 0, images: [] } })).toContain("No same-site images found.");
    expect(renderShipReport({ ...base, redirects: [{ from: "/a", to: "/b/" }] })).not.toContain("Fallback pages");
    expect(kb(10)).toBe("10 B");
    expect(kb(2048)).toBe("2 KB");
  });
});

describe("injectReload", () => {
  it("adds the reload script before </body>, or at the end", () => {
    expect(injectReload("<body>x</BODY>")).toMatch(/^<body>x<script>new EventSource\("\/__reload"\).*<\/script><\/BODY>$/);
    expect(injectReload("x")).toMatch(/^x<script>/);
  });
});
