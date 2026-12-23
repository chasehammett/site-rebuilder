---
name: rebuild-website
description: Rebuild a website the user owns or has permission to copy as clean static code (Next.js or plain HTML), matching its content, layout and scroll behaviour, fixing the source's SEO, accessibility and performance issues, and proving both with scored comparisons. Use for website rebuilds, migrations off a site builder, and recreating pages as code.
---

# Rebuild a website

The tools measure; you build. Never judge a match or a fix by eye when a command can score it. Read `docs/workflow.md` once for the overview.

## 0. Confirm permission and target

- Confirm the user owns the site or has the owner's permission (their old site, a client migration, a licensed template). If they have not said so, ask once. Never rebuild a third party's site to impersonate it.
- Target: **Next.js** (default) or **plain HTML** (`--target html`, for hand-editable static files). Use what the user asked for. Otherwise use Next.js.

## 1. Capture and audit

```bash
npm run capture -- <url> --crawl     # drop --crawl for a single page
```

For each page, read `research/<site>/pages/<page>/` in this order:

1. `brief.md`: sections with ids, **Scroll scenes** (track heights, boundaries, recorded animations), type, color, layout, behaviour, metadata, **Problems**.
2. `audit.md`: issues found in the source. Fix every "Fix in the rebuild" item rather than reproducing it, unless the user explicitly wants an exact replica.
3. `screens/frames/`: what a visitor sees at each scroll position. Look at the desktop and mobile frames.
4. `content.md` (exact copy; do not paraphrase), `specs.md` (hover states and measured element styles), `fonts.css` (paste into the stylesheet).
5. `research/<site>/scripts.md`: every script the site runs and what to do with it. Rebuild "site-code" behaviour, re-embed chat/booking/payments with the owner's own account, re-add analytics only with the owner's ID, drop framework runtimes. Never paste source scripts or copy keys from them.

All assets are already downloaded under `public/sites/<site>/`. Use those paths and never hotlink the source.

## 2. Plan

```bash
npm run plan -- <site> [--page home] [--target html]
```

Each section gets a work order in `pages/<page>/sections/`, naming the one file its builder owns. For pages with several sections, build them in parallel: do the lead step yourself, then hand each work order to a subagent. Read `references/parallel-build.md` first.

## 3. Build

- Lead step: fonts and tokens in the global stylesheet, metadata (title, description, canonical, icons, og:image, lang), and the route with every section in order.
- Root element of each section: `data-clone-section="sNN"` with the brief's id. Compare pairs sections by these ids.
- Pinned scroll scenes and canvas animations: use the clone kit with the brief's numbers, including crossfade curves when the brief lists them. Read `references/scroll-scenes.md`.
- Hard-to-read behaviour (a complex script-driven interaction): run `npm run mirror -- <url>` and `npm run mirror-serve -- <site> --fill`, and study the original running locally.
- Plain-HTML target: read `references/html-target.md`.
- Links: point to rebuilt routes; leave everything else at its real destination. Forms: keep the fields and labels, post to the user's own endpoint or a marked TODO, and never to the source's backend.

Run `npm run dev` (or `npm run dev:html`) on port 3000 and keep it running.

## 4. Compare and fix

```bash
npm run compare -- <site> --page <page> [--section sNN]
```

Open `pages/<page>/compare/latest/report.md`. Work top-down:

1. Health issues and missing copy (binary, cheap).
2. The worst section in "Fix next". Open its image (source | local | diff, red = different). Fix height errors before pixel drift, because a wrong height shifts everything below it.
3. Re-run. `compare/history.md` shows whether the score is moving. If a section stops improving after two attempts, name the difference and move on.

Pass = at least 90% on the layout and visitor scores at every viewport, no health issues, no missing copy.

## 5. Prove the fixes

```bash
npm run build && npm run ship -- <site> --origin https://<production domain>
npm run preview
npm run audit -- --rebuild <site>
```

If the site has forms, ask the user where messages should go and add `--forms netlify` or `--forms formspree:<id>`; add `--analytics ...` only when the user gives an account. Never guess either. `ship` fails on any broken internal link: fix the link or the missing page, then rebuild. Read `research/<site>/audit-rebuild.md`. Everything under "New in the rebuild" must be fixed before delivery. Read `references/fixing-issues.md` for the common fixes. Then run `npm run check`.

## 6. Deliver

Report:
- The compare summary per page (`npm run compare -- <site> --all`).
- The rebuild audit: what was fixed, what remains and who must act on it (hosting or owner).
- Known gaps, named precisely (for example "scene crossfade is stepped, not continuous").
- How to deploy: `out/` for Next.js, or `npm run export:html` then `dist/html/`, each after `npm run ship`. Which hosting file the host uses (`vercel.json`, or `_headers` and `_redirects`); see `docs/shipping.md`.

Never call the result pixel-perfect; quote the scores.
