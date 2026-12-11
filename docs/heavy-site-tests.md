# Test run: JavaScript- and animation-heavy sites

December 2026. One page per site, mobile (390px) and desktop (1440px), on a 2-core cloud machine with no GPU (WebGL renders in software). Each site went through `capture`, then `mirror` + `mirror-serve --fill` + `compare` against the live site. The mirror score is the most direct measure of how much of a site the pipeline can reproduce: it runs the site's own code, so anything missing is something capture or mirror failed to collect.

| Site | What it stresses |
| --- | --- |
| apple.com/airpods-pro | Scroll-scrubbed video streamed in segments, 29,000px page, fonts behind a Referer check |
| stripe.com | Next.js served from a separate CDN domain, WebGL gradient, 4 pinned scenes |
| linear.app | vinext (Vite-based Next.js) with an inline React Server Components stream, wrapper-heavy markup |
| gsap.com | GSAP scroll-triggered animation |
| lusion.co | Full WebGL site that scrolls with JavaScript (the document is one screen tall) |
| framer.com | Framer site, framer-motion, `display: contents` layout wrappers |

## Mirror fidelity (match against the live site)

| Site | Before | After |
| --- | --- | --- |
| Apple | mirror crashed (file and folder with the same name) | **98.4%** mobile, **98.2%** desktop |
| Stripe | 75.4% / 81.4% (CDN files blocked offline) | **97.5%** / **93.6%** |
| Linear | 100% / 100% (but see below) | **100%** / **100%**, passes |
| GSAP | 98.0% / 95.4% | **99.4%** / **96.9%** |
| Lusion | 7.8% / 4.9% (WebGL assets missing) | **89.7%** / **69.4%** (see below) |
| Framer | not run before the fixes | **99.7%** / **97.5%** |

Linear's first 100% was on the old mirror. Copying CDN files without the stream-aware rewrite (below) broke the page entirely, which is how that bug was found; the final 100% is with everything in.

Lusion's remaining gap on desktop is the video reel and the live 3D scene: in the mirror the reel plays, but at a different point in its loop than when the live site was filmed, so those frames differ by about 60% while showing the same content.

Compare still marks every mirror except Linear as FAIL because its health rule counts any failed request, and offline those are analytics beacons (Adobe, Cloudflare RUM, Stripe's `r.stripe.com`, ad pixels) plus, on Stripe, two Next.js build manifests only fetched for in-app navigation. None affect what is rendered. The rule is strict on purpose: a rebuild should have no failed requests.

## Capture

| Site | Before | After |
| --- | --- | --- |
| Apple | 24 sections; frames stopped at 11,100px of 29,000; 0 of 45 font files; scroll video recorded as an unusable `blob:` URL | 28 sections, last one the footer; frames and section crops to the bottom; all fonts; scroll video saved as a playable 4.9 s VP9 file |
| Stripe | desktop `<main>` captured as one 13,600px section | 15 sections on desktop, 17 on mobile |
| Linear | crashed while saving scripts; 2 sections | 12 sections on both viewports |
| GSAP | 7 sections | 11 |
| Lusion | one screen: 0 sections, 1 frame | 32 wheel-driven frames through the whole site, flagged as JavaScript-scrolled |
| Framer | 2 sections covering the last 1,300px of 12,400 | 16 sections named from Framer's own layer names |

Capture took 1.5 to 4 minutes per site; Lusion took 9 minutes because of software WebGL.

## What was fixed

Capture:

- **Frames covered only the first 12,000px.** That limit is for full-page screenshots; frames and the lazy-load warm-up now go to the bottom, with up to 32 evenly spaced frames on long pages. Section crops also work at any depth.
- **Section detection** missed sections behind single-child wrappers (Linear), `display: contents` wrappers (Framer), and containers whose children overlap slightly (Stripe's footnote). It also split footers into single list items (Apple's 30 footnotes). It now looks through wrappers, tolerates small overlaps, and keeps headers, footers, navs, lists, tables and forms whole.
- **Pages that scroll with JavaScript** (Lusion) are filmed with real wheel input, in capture and in compare.
- **Fonts behind a Referer check** (Apple returns 404 without one) are downloaded with the page as Referer.
- **Scroll videos played from `blob:` URLs** are traced to the downloaded file by size; streamed ones (MediaSource) are saved from the segments the page appended.
- **Script saving crashed** when one URL is both a file and a folder (`/customers` and `/customers/team`).

Mirror:

- **Same file and folder name** (`/wss/fonts` and `/wss/fonts/a.woff2`) crashed it; extensionless files are now stored with a typed extension.
- **The site's CDNs** are copied under `_ext/<host>/`, CDN stylesheets' root-relative paths are rebased, and `mirror-serve` falls back to those folders for root-relative requests.
- **Absolute URLs** point at a placeholder that `mirror-serve` fills with its own address. Turning them root-relative broke code that builds URLs (`"/" + "/path"` is not a URL).
- **React Server Components streams** are rewritten row by row, leaving length-prefixed text rows untouched; changing one byte inside them makes React abort the page.
- **Video and audio** are downloaded whole after the browse instead of keeping the first byte range, and the static server answers byte-range requests (HTTP 206) like a real host.

Also: `npm run check` failed after any mirror because the linter scanned the downloaded code.

## Limits seen

- WebGL in software is slow: Lusion took 9 minutes to capture and about 8 to compare.
- HEVC video does not play in the bundled Chromium.
- A live 3D scene never renders the same frame twice, so pixel scores on WebGL-heavy pages understate how close the copy is.
- Cloudflare bot challenges cannot be reached from the test machine.
