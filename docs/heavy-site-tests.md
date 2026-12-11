# Test runs: JavaScript- and animation-heavy sites

December 2026. Twelve sites, one page each, at mobile (390px) and desktop (1440px), on a 2-core cloud machine with no GPU (WebGL renders in software). Each site went through `capture`, then `mirror` + `mirror-serve --fill` + `compare` against the live site.

The mirror score is the most direct measure of how much of a site the pipeline can reproduce: the mirror runs the site's own code, so anything missing is something capture or mirror failed to collect.

**The floor** is the live site compared with itself (`compare <site> --local <live url>`): two visits to the real site, filmed the same way. No copy can reliably score higher, so it is the ceiling for that page.

| Site | What it stresses |
| --- | --- |
| apple.com/airpods-pro | Scroll-scrubbed video streamed in segments, 29,000px page, fonts behind a Referer check |
| stripe.com | Next.js served from a separate CDN domain, WebGL gradient, 4 pinned scenes |
| linear.app | vinext (Vite-based Next.js) with an inline React Server Components stream, wrapper-heavy markup |
| gsap.com | GSAP scroll-triggered animation |
| lusion.co | Full WebGL site that scrolls with JavaScript (the document is one screen tall), physics in Web Workers |
| framer.com | Framer site, framer-motion, `display: contents` layout wrappers |
| allbirds.com | Shopify store with a cookie banner, an email popup that locks scrolling, and a chat widget |
| squarespace.com | Squarespace, video hero, a different example site shown to each visitor |
| webflow.com | Webflow, a Marketo form loaded by JSONP, code that busy-waits on time |
| wix.com | Wix, heavy client rendering |
| wordpress.org/news | WordPress |
| vuejs.org | Vue (VitePress) |

## Results

Final run, on the frozen clock (see below). Mirror and floor are mobile / desktop.

| Site | Mirror | Floor (live vs itself) | Verdict |
| --- | --- | --- | --- |
| Linear | 99.9% / 100% | 99.9% / 100% | At the ceiling |
| WordPress | 100% / 100% | 100% / 100% | At the ceiling |
| Vue | 100% / 100% | 100% / 100% | At the ceiling |
| Apple | 98.9% / 98.4% | 97.6% / 98.9% | At the ceiling |
| GSAP | 100% / 96.2% | 100% / 94.5% | At the ceiling |
| Framer | 98.2% / 98.8% | 99.2% / 99.3% | Within a point |
| Webflow | 98.6% / 98.4% | 99.1% / 98.3% | At the ceiling (filmed on the live clock, see below) |
| Stripe | 94.5% / 97.7%, 98.8% mobile on a rerun | 99.8% / 97.3% | Within noise: only the animated gradient hero differs |
| Allbirds | 95.1% / 99.6%, 98.6% mobile on a rerun | 100% / 100% | Within noise |
| Lusion | 94.0% / 95.3% | 94.7% / 95.9% | At the ceiling, which is below 100%: see below |
| Wix | 86.5% / 96.8% | 76.1% / 95.6% | Above its own floor: the live page does not match itself |
| Squarespace | 93.4% / 87.1% | 99.2% / 89.3%; desktop 89.3% to 99.4% across five runs | Ceiling depends on the visit: see below |

On every site, the mirror reaches what the live site scores against itself, give or take the run-to-run noise. Compare still reports most mirrors as FAIL because its health rule counts every failed request, and offline those are analytics and ad beacons. None affect what is rendered. The rule is strict on purpose, because a rebuild should have no failed requests.

### Why some ceilings are below 100%

These are properties of the sites, shown by comparing each live site with itself:

- **Lusion** builds its hero from a physics simulation of falling pieces. Even with time frozen and random numbers fixed, two visits put the pieces in different places, because the work runs in three Web Workers that the frozen clock does not reach. Live against itself: 94.7% / 95.9%.
- **Squarespace** shows each visitor one of several example sites in its hero ("Botanica", "Lio Agency", "Academic Lessons"). The HTML is identical on every request and seeding `Math.random` and `crypto` does not change the choice, so it is made by a request the browser cannot control. A saved copy matches only the visits that happen to get the same example: on desktop the live page scored between 89.3% and 99.4% against itself across five runs.
- **Wix** renders differently on two visits in a row, 76.1% on mobile. The mirror scored higher than that, which only means it landed closer to the visit it was compared with.

## The frozen clock

The first round compared pages in real time, and live animation looked like a difference: the live Framer homepage scored 83.0% against itself on desktop, Stripe 95.1%, Apple 94.9%. Compare now films both pages on a **frozen clock**:

- both pages start from the same fake time and are paused at the same moment, and time moves only in identical jumps;
- `Math.random`, `crypto.getRandomValues` and `crypto.randomUUID` return the same sequence on both;
- video and audio do not play (playback runs on real time, which the fake clock does not reach), and are held on the same frame for each screenshot.

| Live site vs itself (mobile / desktop) | Real time | Frozen clock |
| --- | --- | --- |
| Framer | 99.7% / 83.0% | 99.2% / 99.3% |
| Stripe | 95.1% / 96.0% | 99.8% / 97.3% |
| Apple | 95.8% / 94.9% | 97.6% / 98.9% |
| Lusion | 91.2% / 83.5% | 94.7% / 95.9% |

On the demo rebuild the score is the same either way (99.8% / 99.9%), so the frozen clock removes noise without hiding real differences. It is the default; `--live-clock` turns it off.

Two cases it cannot handle, both detected:

- **Code that waits for time to pass in a loop** (`while (performance.now() < t) {}`) never finishes when time does not move. Webflow has some. Every frozen-clock step has a 20-second deadline; if a page stops responding, compare films that page on the live clock for both sides and the report says so.
- **Work in Web Workers** keeps real time (Lusion's physics), so it can still differ between visits.

## Capture

| Site | First version | Now |
| --- | --- | --- |
| Apple | 24 sections; frames stopped at 11,100px of 29,000; 0 of 45 font files; scroll video recorded as an unusable `blob:` URL | 28 sections, last one the footer; frames and section crops to the bottom; all fonts; scroll video saved as a playable 4.9 s VP9 file |
| Stripe | desktop `<main>` captured as one 13,600px section | 15 sections on desktop, 17 on mobile |
| Linear | crashed while saving scripts; 2 sections | 12 sections on both viewports |
| GSAP | 7 sections | 11 |
| Lusion | one screen: 0 sections, 1 frame | 32 wheel-driven frames through the whole site, flagged as JavaScript-scrolled |
| Framer | 2 sections covering the last 1,300px of 12,400 | 16 sections named from Framer's own layer names |
| Allbirds | crashed on a section crop; then measured the email popup as a one-screen page | Cookie banner declined and popup hidden (both listed for the rebuild); full 3,662px page |
| Squarespace | the audit after capture never finished | Finishes in about 90 seconds |

## What was fixed

Capture:

- **Frames covered only the first 12,000px.** That limit is for full-page screenshots; frames and the lazy-load warm-up now go to the bottom, with up to 32 evenly spaced frames on long pages. Section crops work at any depth and are clamped to the page, and a failed crop is reported instead of stopping the capture.
- **Section detection** missed sections behind single-child wrappers (Linear), `display: contents` wrappers (Framer), and containers whose children overlap slightly (Stripe's footnote). It also split footers into single list items (Apple's 30 footnotes). It now looks through wrappers, tolerates small overlaps, and keeps headers, footers, navs, lists, tables and forms whole.
- **Popups and cookie banners** covered the page and locked scrolling (Allbirds). They are closed before measuring: cookie banners get "decline", popups their own close button, and anything left that is marked as a dialog or named like a popup is hidden. Full-screen elements that are not popups (a WebGL canvas) are left alone. The capture lists what was closed.
- **Pages that scroll with JavaScript** (Lusion) are filmed with real wheel input, in capture and in compare.
- **Fonts behind a Referer check** (Apple returns 404 without one) are downloaded with the page as Referer.
- **Scroll videos played from `blob:` URLs** are traced to the downloaded file by size; streamed ones (MediaSource) are saved from the segments the page appended.
- **Script saving crashed** when one URL is both a file and a folder (`/customers` and `/customers/team`), and on tracking URLs longer than a file name may be (Squarespace). Paths get an extension from their content and over-long names are shortened.

Audit:

- **It could hang forever** on a page that keeps making requests (Squarespace): it read the response list while the page was still adding to it, and waited without limit for responses that never complete. It now stops collecting first and gives each read a time limit.

Mirror:

- **Same file and folder name** (`/wss/fonts` and `/wss/fonts/a.woff2`) crashed it; extensionless files are now stored with a typed extension. Paths too long to be file names (tracking pixels) are not stored.
- **The site's CDNs** are copied under `_ext/<host>/`, CDN stylesheets' root-relative paths are rebased, and `mirror-serve` falls back to those folders for root-relative requests.
- **Absolute URLs** point at a placeholder that `mirror-serve` fills with its own address. Turning them root-relative broke code that builds URLs (`"/" + "/path"` is not a URL).
- **React Server Components streams** are rewritten row by row, leaving length-prefixed text rows untouched; changing one byte inside them makes React abort the page.
- **JSONP responses** (Webflow's Marketo form) call a function named in the request, which changes on every visit. A stored copy broke the form and cost Webflow 17 to 27 points; they now always load live.
- **Video and audio** are downloaded whole after the browse instead of keeping the first byte range, and the static server answers byte-range requests (HTTP 206) like a real host.

Also: `npm run check` failed after any mirror because the linter scanned the downloaded code.

## Limits

- WebGL renders in software here: Lusion takes about 9 minutes to capture and 4 to compare.
- HEVC video does not play in the bundled Chromium.
- Content chosen per visitor (A/B tests, rotating heroes) and work in Web Workers cannot be made repeatable from the browser. Compare a site with itself to see how much of its score that accounts for.
- Cloudflare bot challenges cannot be reached from the test machine.
