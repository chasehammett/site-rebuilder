# site-rebuilder

Rebuild a website you own, or have permission to copy, as clean static code. It fixes what was wrong with the original and proves both the match and the fixes with numbers.

**New here?** Start with the step-by-step guide: [docs/how-to-use.md](docs/how-to-use.md).

![Compare report on the included demo: live site, first-pass rebuild, and the differences in red](docs/images/compare-diff.png)

*Compare output on the included demo site. The first-pass rebuild got the services section's spacing wrong; compare measured the section 19% too tall and drew the differences in red.*

## Results on the demo

The repo includes a small fictional business page with real-world problems planted in it, and a rebuild of it ([examples/harbor-hardware](examples/harbor-hardware)). These numbers are from running the tools on that pair:

| | Desktop match | Mobile match | Notes |
|---|---|---|---|
| First pass | 93.9% | 93.4% | Compare ranked the services section first to fix: 19.1% too tall on desktop |
| After fixing that section | **99.9%** | **99.8%** | Passes the stricter 95% bar |

| Rebuild audit | Count |
|---|---|
| Source issues fixed by the rebuild | 10 (low contrast, missing alt text, unlabeled icon link, small tap target, missing h1, meta description, canonical, favicon, social tags, business details missing from structured data) |
| Fixed after `npm run ship` | 2 more (robots.txt and sitemap.xml), 12 in total |
| Still present | 2 (thin content, and no phone, email or contact form: both need the owner) |
| New issues introduced by the rebuild | 0 |

On a real production site with a scroll-driven canvas animation, the offline mirror scored 100% against the live site on mobile, tablet and desktop.

On twelve JavaScript- and animation-heavy sites (Apple, Stripe, Linear, GSAP, Lusion, Framer, a Shopify store, Squarespace, Webflow, Wix, WordPress and Vue), the offline mirror reaches the score the live site gets against itself on every one: 98% to 100% on most, and the live site's own ceiling where it changes between visits (Lusion's 3D physics, Squarespace's per-visitor hero). Those runs found and fixed 20 bugs; see [docs/heavy-site-tests.md](docs/heavy-site-tests.md).

## What it does

```
capture ──► audit ──► plan ──► build ──► compare ──► edit ──► ship ──► audit --rebuild ──► deliver
```

- **Capture** measures the live site at four screen sizes: scroll frames, every asset (checked by its bytes), fonts, type and color tokens, per-element specs, hover states, exact copy, every script with what to do about it, and pinned scroll scenes (timelines, crossfade curves, recordings of canvas animations).
- **Audit** runs 57 checks across SEO, accessibility, performance, reliability, security, content and conversion (a button on the first screen, tap-to-call phone numbers, a way to get in touch, business details for local search), and says whether each fix belongs to the rebuild, the hosting or the owner.
- **Plan** splits each page into per-section work orders that several builders can work on in parallel.
- **Compare** scores the rebuild against the source, section by section and screen by screen, and points at the worst differences with diff images.
- **Edit** (`npm run edit`) opens the rebuild in a browser where anyone can click text to retype it or click a picture to replace it; Save writes the change back into exactly the right spot in the source files.
- **Ship** finishes the build for production: responsive WebP images sized from the measured layout, redirects from the old URLs, security and cache headers for Vercel, Netlify and Cloudflare, a sitemap, and a build-failing broken-link check. Optionally it makes forms deliver messages (Netlify Forms or Formspree) and adds analytics (Plausible, Umami, Cloudflare or Vercel). See [docs/shipping.md](docs/shipping.md).
- **Audit the rebuild** lists which source issues were fixed, which remain, and anything new.
- **Deliver** as a Next.js static export or plain HTML files.
- **Mirror** (optional) makes a working offline copy where the site's own scripts run unchanged.

Started from [ai-website-cloner-template](https://github.com/JCodesMore/ai-website-cloner-template), which is a prompt and an empty starter; everything that measures, scores and audits was built here.

## Setup

```bash
npm install
npm run browsers      # one-time Chromium download
```

Needs Node 22.18 or newer.

## Quick start

```bash
npm run capture -- https://your-site.com --crawl      # measure + audit
npm run plan -- your-site-com                         # work orders per section
npm run dev                                           # build the pages (or ask your agent: /rebuild https://your-site.com)
npm run compare -- your-site-com --all                # score every page
npm run edit                                          # optional: click to change text and images, Save writes the files
npm run build && npm run ship -- your-site-com --origin https://www.your-site.com   # images, redirects, headers, link check
npm run preview
npm run audit -- --rebuild your-site-com              # prove the issues are fixed
```

Try it on the demo first: [examples/harbor-hardware/README.md](examples/harbor-hardware/README.md).

Working offline copy instead of a rebuild: `npm run mirror -- https://your-site.com` then `npm run mirror-serve -- your-site-com --fill`.

Audit any site without rebuilding it: `npm run audit -- https://any-site.com --crawl`, or just the pages you name: `npm run audit -- https://any-site.com https://any-site.com/order --site any-site`. In Claude Code: `/audit-site https://any-site.com`.

All commands: `npm run help`.

## How it is built

- **TypeScript on Node with Playwright**, run directly with Node's type stripping (no build step for the tools).
- **Measured, not eyeballed.** Pixel diffs run inside the browser on canvases, so no image library is needed. Scores combine pixel drift with height errors, because a wrong height shifts everything below it.
- **Pure logic is kept separate from browser code.** Checks, scoring, URL rules and curve math are plain functions with unit tests: 361 tests, a 95% coverage gate (currently 99% of lines), plus a test that keeps the audit docs in sync with the code.
- **No third-party services.** The static server, image diffing, WebP encoding (Chromium's own encoder), font-width math and robots/sitemap generation are all in the repo.
- **Production features borrowed from Hugo, without the dependency:** measured responsive images, a content-hashed image cache, redirects for old URLs, fingerprinted assets, a broken-link gate and live reload. **Ideas borrowed from website builders such as Webild**, written from scratch: click-to-edit, working forms, one-flag analytics and conversion checks ([docs/shipping.md](docs/shipping.md#where-the-ideas-came-from)).
- **CI** on GitHub Actions and GitLab: lint, typecheck, tests, build, then compare and audit every committed rebuild.

## How this was built

I built this with AI coding agents (Claude). I set the scope, the quality bar and the constraints: measured scores instead of visual judgement, a 95% test-coverage gate, no third-party services, and fixing the source's problems rather than copying them. I directed the work feature by feature, and I verified each feature against a real production site or the included demo before it was committed. Each commit message ends with an `Agent:` line describing what the agent did.

The repo is also built to be used by agents: `AGENTS.md` and the `/rebuild` skill turn the workflow into a scored loop an agent can run on its own, including parallel section builds.

## Where things are

| Folder | What it holds |
|---|---|
| `tools/` | The measuring code: capture, audit, compare, plan, mirror, export. Map in [tools/README.md](tools/README.md). |
| `src/` | **Next.js target.** `app/` routes, `components/sections/` rebuilt sections, `components/clone-kit/` scroll behaviour. |
| `html/` | **Plain-HTML target.** Pages, `css/site.css`, `js/clone-kit.js`. See [html/README.md](html/README.md). |
| `examples/` | The demo site and its rebuild. |
| `research/<site>/` | Capture output, audits and compare reports. Map in [docs/research-layout.md](docs/research-layout.md). |
| `public/sites/<site>/` | Downloaded assets the rebuild serves. |
| `mirror/<site>/` | Offline copies from `npm run mirror`. |
| `docs/` | How everything works. |
| `.agents/skills/rebuild-website/` | The agent workflow (`/rebuild` in Claude Code). |
| `.github/`, `.gitlab-ci.yml` | CI. |

## Docs

- [Workflow](docs/workflow.md): every step, end to end
- [Audit checks](docs/audit-checks.md): every check, its severity and where the fix belongs
- [Clone kit](docs/clone-kit.md): pinned scroll scenes and recorded canvas animations
- [Parallel builds](docs/parallel-builds.md): work orders and file ownership
- [Research layout](docs/research-layout.md): every output file
- [How to use](docs/how-to-use.md): step-by-step guide for each job (check, copy, rebuild, publish)
- [Heavy-site test run](docs/heavy-site-tests.md): Apple, Stripe, Linear, GSAP, Lusion and Framer, before and after
- [CI](docs/ci.md) and [Testing](docs/testing.md)

## Limits

- Pages are captured as an anonymous visitor sees them: no logins, A/B variants or geo-specific content.
- Scroll scenes are recorded as boundaries and opacity curves; movement such as sliding or scaling is left to the scroll frames.
- Pointer-driven canvases are not recorded; hover effects are recorded as style changes.
- The bundled Chromium cannot play HEVC (H.265) video, which some sites serve to Safari only; those videos show as blank in screenshots. WebGL renders in software, so 3D-heavy pages capture slowly.
- Pages that scroll with JavaScript (a one-screen document, as on many WebGL sites) are filmed with wheel input; they have no section crops.
- The mirror cannot run server features (form posts, APIs); MIRROR.md lists them.
- Copy and assets belong to the site owner. Only rebuild sites you own or have permission to copy.

MIT licensed; see LICENSE.
