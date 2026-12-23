import { defineConfig } from "vitest/config";

// Unit tests cover every module that is pure logic (no browser, no network,
// no file system). Browser-driving modules are covered end to end by running
// capture, audit and compare against a real site; see docs/testing.md.
export default defineConfig({
  test: {
    include: ["tools/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [
        "tools/shared/{sniff,css,naming,markdown,geometry,local-url}.ts",
        "tools/audit/contrast.ts",
        "tools/audit/text-width.ts",
        "tools/audit/types.ts",
        "tools/audit/audit-report.ts",
        "tools/audit/audit-urls.ts",
        "tools/audit/checks/*.ts",
        "tools/capture/{crawl-urls,scene-timeline,hover-diff,script-catalog}.ts",
        "tools/mirror/mirror-paths.ts",
        "tools/compare/{scoring,copy-check,compare-report}.ts",
        "tools/export/{html-assets,seo-render,fingerprint}.ts",
        "tools/mirror/flight-text.ts",
        "tools/shared/time-limit.ts",
        "tools/ship/{responsive,img-tags,flight-payload,redirects,hosting-config,link-check,ship-report,site-services}.ts",
        "tools/plan/owned-files.ts",
        "tools/edit/{html-source,source-text,text-match}.ts",
        "src/components/clone-kit/scene-math.ts",
      ],
      thresholds: { lines: 95, statements: 95, functions: 95, branches: 95 },
    },
  },
});
