# Workflow

How a site goes from "live somewhere" to "rebuilt, verified and better than the original". Every step is one npm script; the agent skill (`.agents/skills/rebuild-website/SKILL.md`) follows the same order.

```
 capture ──► audit ──► plan ──► build ──► compare ──► audit --rebuild ──► deliver
 (measure)   (find     (split   (write     (score vs    (prove issues      (static
             issues)   work)    code)      source)      were fixed)        export)
                                  ▲            │
                                  └── fix ◄────┘
```

## 0. Permission

Only rebuild a site the client owns or has the owner's permission to copy: their own old site, a migration off a builder, a licensed template.

## 1. Capture

```bash
npm run capture -- https://site.com            # one page
npm run capture -- https://site.com --crawl    # sitemap + linked pages (default up to 25)
```

Writes `research/<site>/` and `public/sites/<site>/` (see [research-layout.md](research-layout.md)). Capture also runs the audit unless you pass `--no-audit`.

Besides the visuals, capture records **hover states** (in `specs.md`) and every **script and data file** the site runs (in `research/<site>/scripts.md`): what each one is (analytics, chat, payments, framework runtime, the site's own code...) and what the rebuild should do with it.

### Mirror (optional)

```bash
npm run mirror -- https://site.com [--crawl]
npm run mirror-serve -- <site> --fill          # on :4100
```

A working offline copy: original HTML, CSS and JavaScript at their original paths, so the site's own scripts run unchanged. Use it as a fallback deliverable, as a reference while rebuilding a complex interaction, or as a 100% baseline for compare (`--local http://localhost:4100`). `--fill` fetches any file the site's scripts ask for that the mirror pass missed. `MIRROR.md` lists what still loads from third parties and what cannot work without a server (forms, APIs).

What the mirror handles so the copy actually runs:

- **The site's CDNs.** Hosts that serve its styles or fonts, or carry its name (`b.stripecdn.com` for stripe.com), are copied under `_ext/<host>/`. Their root-relative CSS paths are rebased, and `mirror-serve` also looks in those folders for root-relative requests, since some sites only use their CDN on their real hostname.
- **Absolute URLs.** Links to the site and its CDNs become `__MIRROR_ORIGIN__`, which `mirror-serve` replaces with its own address. Code that builds or parses absolute URLs (Next.js does) keeps working, so always serve the copy with `mirror-serve`.
- **React Server Components streams** (Next.js, vinext) are rewritten row by row. Length-prefixed text rows are never changed, because one wrong byte count makes the page fail to load.
- **Video and audio** arrive in byte ranges during the browse, so they are downloaded whole afterwards.
- **Files and folders with the same name** (`/wss/fonts` and `/wss/fonts/a.woff2`): extensionless files are stored as `fonts.__file.css` and served with the right type.
- **Subresource integrity** hashes are removed, since rewritten files no longer match them.

## 2. Audit

Runs automatically with capture; run it alone on any URL with `npm run audit -- https://site.com [--crawl]`. Read `research/<site>/audit.md`. It groups issues by where the fix belongs. Everything under "Fix in the rebuild" should be fixed in the copy rather than reproduced. See [audit-checks.md](audit-checks.md).

On its own, `npm run audit` also makes a ready-made sales asset: a plain-language list of what is wrong with a prospect's current site.

## 3. Plan

```bash
npm run plan -- <site> [--page home] [--target next|html]
```

Writes one work order per section, plus a README naming the file each builder owns. One builder can work through them in order, or several can work in parallel. See [parallel-builds.md](parallel-builds.md).

## 4. Build

- **Next.js target** (default): `src/app/` routes, `src/components/sections/<page>/` section components, `src/app/globals.css`. Run `npm run dev`.
- **Plain-HTML target**: `html/` pages, `html/css/site.css`, `html/js/clone-kit.js`. Run `npm run dev:html`.

Pinned scroll scenes and canvas animations use the clone kit ([clone-kit.md](clone-kit.md)) with the numbers from the brief.

## 5. Compare

```bash
npm run compare -- <site> --page home          # one page
npm run compare -- <site> --page home --section s03   # one section, fast
npm run compare -- <site> --all                # every captured page, plus a summary
```

Each viewport gets a **layout score** (section by section, height errors included) and a **visitor score** (screenshots at the same scroll positions). Pass means at least 90% on both at every viewport, no health issues (console errors, failed requests, broken images, sideways scroll, files hotlinked from the source), and no missing copy. The report ranks the worst sections and links source | local | diff images.

Both pages are filmed on a **frozen clock**: the same fake time, paused at the same moment, the same random numbers (`Math.random` and `crypto`), and video paused on the same frame. Live animation is therefore not counted as a difference. Without it, the same live site scored as low as 83% against itself. `--live-clock` films in real time instead. Two things it cannot freeze: work in Web Workers (some 3D physics) and content the site picks per visitor (A/B tests). To see the best score a page can reach, compare the live site with itself: `npm run compare -- <site> --local https://the-live-site.com`.

Before measuring, cookie banners and popups are closed (cookie banners get "decline") so the page underneath is what gets compared. The capture lists what was closed.

### Owner edits

`npm run edit` (Next.js, in front of `next dev`) or `npm run edit -- --target html` serves the rebuild with an editor: press **Edit**, click text to type, click an image to replace it, **Save**. Plain HTML pages are served with every element tagged by the file and offset it came from, so a save changes exactly that spot; on Next.js the old text must appear exactly once in `src/`. Only the words that changed are sent, so nothing the page's scripts did at runtime reaches the files. Anything it cannot place is listed after the save and left alone. `/edit <description>` does the same through the agent, then re-runs compare and the rebuild audit.

## 6. Audit the rebuild

```bash
npm run build && npm run ship -- <site> --origin https://www.site.com   # production build, finished
npm run preview                                # serves out/ on :4000 with the shipped headers
npm run audit -- --rebuild <site>
```

Lists source issues the rebuild **fixed**, issues **still present**, and anything **new in the rebuild**. Audit the production build, not `npm run dev`: dev servers add megabytes of tooling. Routes that are not rebuilt yet are skipped.

## 7. Deliver

- Next.js: `npm run build` then `npm run ship -- <site> --origin https://www.site.com`, and deploy `out/`.
- Plain HTML: `npm run export:html` (only the assets the pages use, hashed CSS and JS) then `npm run ship -- <site> --target html --origin https://www.site.com`, and deploy `dist/html/`.
- `ship` adds responsive images, redirects from old URLs, hosting headers, robots.txt and sitemap.xml, and fails on broken links. `--forms netlify|formspree:<id>` makes forms deliver messages, and `--analytics plausible:<pa-id>|umami:<id>|cloudflare:<token>|vercel` adds visitor counts. See [shipping.md](shipping.md).
- `npm run seo-files` writes robots.txt and sitemap.xml into `public/` or `html/` instead, if you want them in source control.

Hand over the compare summary, the rebuild audit (fixed / remaining / new), and the "hosting" and "owner" items the client still needs to act on.

## CI

`npm run verify` runs compare and the rebuild audit for every captured site. The GitHub and GitLab pipelines run it on every push. See [ci.md](ci.md).
