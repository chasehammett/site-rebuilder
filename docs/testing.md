# Testing

## Unit tests

```bash
npm test            # all tests
npm run coverage    # with the coverage gate (95% lines, statements, functions, branches)
```

Tests live in `tools/test/`, mirroring `tools/`. They cover every module that is pure logic, which is listed in `vitest.config.ts`:

- `shared/`: file sniffing, CSS parsing, naming, markdown, geometry
- `audit/`: contrast math, Arial text widths, every check, merging, report rendering and the rebuild diff
- `capture/`: crawl URL rules, scene timelines and curves, hover diffs, script classification
- `mirror/`: URL-to-file mapping, link rewriting, CDN detection, React Server Components streams
- `src/components/clone-kit/scene-math.ts`: scene switching and curve interpolation
- `compare/`: scoring, copy check, report rendering
- `export/` and `plan/`: asset references, partial includes, SEO files, fingerprinting and CSS minify, file ownership
- `ship/`: image widths and `sizes`, `<img>` and preload rewriting, Next.js payload rewriting, redirects, hosting files, broken links, the ship report

`tools/test/fixtures/page-facts.ts` builds a healthy page's audit facts. Each audit test starts from it and changes one thing, so a test reads as "a good page, except ...".

`tools/test/audit/docs-sync.test.ts` fails if a check is missing from `docs/audit-checks.md`.

## End-to-end

Modules that drive a browser (capture, the audit runner, compare, scene recording) are tested by running them against a real site:

```bash
npm run capture -- https://site.com --crawl --max-pages 4
npm run plan -- site-com --page home
npm run dev                                       # after building the page
npm run compare -- site-com --page home
npm run build && npm run ship -- site-com --origin https://www.site.com
npm run preview
npm run audit -- --rebuild site-com
```

For `ship`, check in a browser that the page downloads `_img/*.webp` files and none of the originals, at a phone and a desktop size, and that the console has no hydration errors. Do the same after clicking an in-app link in a Next.js build. That is how the image step was verified (see [shipping.md](shipping.md)).

The strongest fidelity check is the mirror: `npm run mirror -- https://site.com`, `npm run mirror-serve -- site-com --fill`, then `npm run compare -- site-com --local http://localhost:4100`. A complete mirror scores at or near 100%, which also proves capture and compare are measuring correctly on that site.

A useful sanity check: compare a site with itself (`npm run compare -- site-com --local https://site.com`). Both scores should be 100% at every viewport (the run still says FAIL, because the "rebuild" loads files from the source site). Anything under 100% is nondeterminism in the page, such as autoplaying carousels or random content, and is the noise floor for that site.
