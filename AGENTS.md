# site-rebuilder: agent guide

Rebuilds websites the user owns, or has permission to copy, as clean static code. Whenever asked to rebuild, copy, clone or migrate a site, follow `.agents/skills/rebuild-website/SKILL.md`. When asked to audit or review a site, run `npm run audit`.

## Commands

| Command | Does |
|---|---|
| `npm run capture -- <url> [--crawl]` | Measure the source and audit it into `research/<site>/` and `public/sites/<site>/` |
| `npm run audit -- <url> [--crawl]` | Audit any site |
| `npm run audit -- --rebuild <site>` | Audit the production rebuild against the source audit |
| `npm run plan -- <site> [--page p] [--target html]` | Per-section work orders |
| `npm run compare -- <site> [--page p \| --all] [--section sNN]` | Score the rebuild; exit 0 only on PASS |
| `npm run ship -- <site> [--target html] [--origin https://...]` | Finish the build: responsive images, redirects, headers, sitemap, broken-link check |
| `npm run seo-files -- <site> --origin https://...` | robots.txt and sitemap.xml into `public/` or `html/` |
| `npm run mirror -- <url> [--crawl]` / `npm run mirror-serve -- <site> --fill` | Working offline copy on :4100 |
| `npm run dev` / `npm run dev:html` | Next.js / plain-HTML dev server on :3000 (dev:html live-reloads) |
| `npm run build && npm run preview` | Static export served on :4000 |
| `npm run export:html` | Plain-HTML deliverable in `dist/html/` (hashed CSS/JS, minified CSS) |
| `npm run verify` | CI: compare and audit every captured site |
| `npm run check` | Lint, typecheck, tests (95% coverage gate), build |

## Stack

Next.js 16 App Router with static export, React 19, TypeScript strict, Tailwind CSS v4 available. No component library is preinstalled; add one only if the source design calls for it. Next.js 16 differs from older versions: check `node_modules/next/dist/docs/` before using an API you are unsure of.

## Rules

- Use the captured assets and fonts. Never hotlink the source or substitute "similar" fonts or icons.
- Use the copy in `content.md` verbatim. Never invent copy, prices or facts.
- Never paste the source's scripts into the rebuild; `scripts.md` says what to rebuild, re-embed or drop. Never copy API keys or account IDs from them.
- Root element of every rebuilt section: `data-clone-section="sNN"`.
- Fix the source's "Fix in the rebuild" audit issues instead of copying them.
- One owner per file when building in parallel (see `docs/parallel-builds.md`).
- Finished means compare passes, the rebuild audit has nothing new, and `npm run check` passes, or you have reported exactly what still differs.
- In `tools/`: keep pure logic in its own file with tests, keep in-page functions self-contained, and keep `npm run coverage` at or above 95%. See `tools/README.md`.
