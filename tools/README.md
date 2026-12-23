# tools/

The measuring code. Every npm script enters through `cli.ts`. TypeScript runs directly on Node 22.18+ (type stripping), with no build step.

```
cli.ts                     argument parsing and the command list (npm run help)

shared/                    used by every command
  browser.ts               viewports, loading a page like a visitor (popups closed), screenshots,
                           scroll and wheel frames, the frozen clock used by compare
  page-probes.ts           in-page measurements: sections (splits stacked containers, looks through
                           single-child and display: contents wrappers, keeps headers, footers and
                           lists whole), element specs, design tokens, health, popup closing
  time-limit.ts            pure: a promise that gives up after a time limit
  research-paths.ts        where every output file lives (the only place that knows)
  site-index.ts            research/<site>/site.json read/write
  naming.ts                slugs, routes, component and file names
  local-url.ts             where a captured page lives on the rebuild
  sniff.ts                 file type and image size from bytes
  css.ts                   @font-face and breakpoint parsing
  geometry.ts, markdown.ts small helpers

capture/                   npm run capture
  capture-site.ts          orchestrates: crawl, capture each page, write assets and reports
  capture-page.ts          one page at every viewport
  assets.ts                collects, downloads, verifies and writes every asset
  blob-media.ts            pure: traces videos played from blob: URLs back to the downloaded file
  scroll-scenes.ts         records pinned scenes, opacity curves and canvas animations
  scene-timeline.ts        pure: samples -> timeline -> boundaries; curve simplification
  hover-states.ts          hovers each distinct control and records what changes
  hover-diff.ts            pure: computed-style before/after diff
  scripts.ts               collects every script and data file; writes scripts.md
  script-catalog.ts        pure: what a script is (analytics, chat, runtime...) and what to do
  crawl.ts / crawl-urls.ts page discovery (runtime / pure URL rules)
  capture-report.ts        brief.md, content.md, specs.md

audit/                     npm run audit
  audit-site.ts            loads pages, gathers facts, runs checks, writes reports
  audit-probe.ts           in-page fact gathering
  types.ts                 PageFacts, SiteFacts, Issue
  checks/                  one pure file per category; index.ts runs them all
  contrast.ts              WCAG contrast math
  audit-report.ts          audit.md and the rebuild diff

compare/                   npm run compare / verify
  compare-site.ts          one page, one section, or all pages
  compare-page.ts          snapshots, pairing sections, scoring one page
  pixel-diff.ts            in-browser canvas diff (no image library)
  scoring.ts               penalties, grades, drift regions
  copy-check.ts            missing copy
  compare-report.ts        report.md and compare-summary.md

plan/                      npm run plan
  section-briefs.ts        work orders per section
  owned-files.ts           which file each section builder owns

mirror/                    npm run mirror, mirror-serve
  mirror-site.ts           saves the original pages, every same-site file at its path and the site's
                           CDN files under _ext/; downloads media whole; --fill
  mirror-paths.ts          pure: URL -> file path, link rewriting to the mirror origin, CDN detection
  flight-text.ts           pure: rewriting React Server Components streams without breaking them

export/                    npm run export:html, seo-files, preview, dev:html
  export-html.ts / html-assets.ts   plain-HTML export (runtime / pure)
  fingerprint.ts           pure: content-hashed names, reference rewriting, CSS minify
  seo-files.ts / seo-render.ts      robots.txt and sitemap.xml (runtime / pure)
  static-server.ts         dependency-free static server (includes, _headers/_redirects, live reload, --fill and editor hooks)
  serve.ts                 command-line wrapper for it

ship/                      npm run ship (see docs/shipping.md)
  ship-site.ts             runs the steps below on a build folder
  images.ts                measures images in the built pages, encodes WebP versions, rewrites tags
  responsive.ts            pure: which widths to make, sizes, lazy/priority
  img-tags.ts              pure: <img> and image-preload rewriting
  flight-payload.ts        pure: the same for Next.js navigation payloads
  redirects.ts             pure: old URL -> new route
  hosting-config.ts        pure: vercel.json, _headers, _redirects, fallback pages (and reading them back)
  link-check.ts            pure: broken internal links
  site-services.ts         pure: --forms and --analytics (snippets, form discovery, forms.js, __forms.html)
  ship-report.ts           pure: ship-report.md

edit/                      npm run edit (click-to-edit in the browser, Save writes the source)
  edit-server.ts           serves the HTML target annotated, or proxies next dev; save and upload routes
  editor-client.js         the in-page toolbar and editing (runs in the browser)
  html-source.ts           pure: element positions in HTML source, annotate, apply edits by position
  source-text.ts           pure: find text and image paths in src/ and replace them when unique
  text-match.ts            pure: match browser text against source (whitespace, entities, JSX {" "})

test/                      mirrors the folders above; fixtures/ holds shared test data
```

## Conventions

- **Pure logic lives in its own file** (`*-urls.ts`, `*-timeline.ts`, `checks/*.ts`, `*-render.ts`) so it can be unit tested without a browser. Runtime files only wire things together.
- **In-page functions** passed to `page.evaluate` (in `page-probes.ts`, `audit-probe.ts`, `pixel-diff.ts`, `scroll-scenes.ts`) are serialised into the browser. They must be self-contained: no imports and no references to module scope.
- **Measure what visitors see before full-page screenshots.** Full-page capture resizes the viewport, and sites that react to resize (layout switches, motion fallbacks) would otherwise be measured in the wrong state.
- **Never measure an error page.** Navigation goes through `gotoChecked`, which retries transient failures and throws instead of scoring a 5xx.
