# Audit checks

Every check `npm run audit` (and `npm run capture`) runs. Each finding says **where the fix belongs**:

- **rebuild**: fix it in the copied site. The rebuild should not reproduce the source's mistakes.
- **hosting**: server, DNS or deploy settings (headers, redirects, response time).
- **owner**: needs a decision or content from the site owner.

Pages are checked at desktop (1440px) and mobile (390px). Timings are measured on the machine running the audit, so treat them as relative signals, not field data. A unit test keeps this list in sync with the code.

## SEO (`tools/audit/checks/seo.ts`)

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `seo/title-missing` | high | rebuild | No `<title>` |
| `seo/title-length` | low | rebuild | Title under 15 characters, or wider than about 600px in 20px Arial (Google truncates by width, roughly 50-60 characters) |
| `seo/description-missing` | medium | rebuild | No meta description |
| `seo/description-length` | low | rebuild | Description under 50 characters, or wider than about 920px in 13px Arial, the desktop cut-off (mobile shows about 680px). Google sets no length limit; it truncates to fit the screen. The finding quotes what desktop will show. |
| `seo/h1-missing` | medium | rebuild | No visible h1 |
| `seo/h1-multiple` | low | rebuild | More than one visible h1 |
| `seo/heading-skip` | low | rebuild | A heading level jumps by more than one (h2 to h4) |
| `seo/noindex` | high | owner | `meta robots` contains noindex |
| `seo/canonical-missing` | low | rebuild | No `rel=canonical` |
| `seo/social-tags` | low | rebuild | Missing og:title or og:image |
| `seo/favicon-missing` | low | rebuild | No icon link |
| `seo/robots-missing` | low | rebuild | No robots.txt (site-wide) |
| `seo/robots-blocks-all` | high | owner | robots.txt disallows everything for all crawlers |
| `seo/sitemap-missing` | low | rebuild | No sitemap.xml or sitemap listed in robots.txt |
| `seo/duplicate-titles` | medium | rebuild | Two or more pages share a title |
| `seo/duplicate-descriptions` | low | rebuild | Two or more pages share a description |

`npm run seo-files` writes robots.txt and sitemap.xml for the rebuild.

## Accessibility (`tools/audit/checks/accessibility.ts`)

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `a11y/img-alt` | high | rebuild | A visible, non-decorative image has no alt attribute (WCAG 1.1.1) |
| `a11y/link-name` | high | rebuild | A link has no accessible name (2.4.4) |
| `a11y/button-name` | high | rebuild | A button has no accessible name (4.1.2) |
| `a11y/field-label` | high | rebuild | A form field has no label (1.3.1, 3.3.2) |
| `a11y/contrast` | high below 3:1, else medium | rebuild | Text contrast under 4.5:1 (3:1 for large text) (1.4.3). Text over images is skipped. |
| `a11y/target-size` | medium | rebuild | A control is under 24x24px on mobile (2.5.8). Links inside sentences and controls with a large enough `<label>` are exempt. |
| `a11y/zoom-disabled` | high | rebuild | Viewport meta blocks pinch zoom (1.4.4) |
| `a11y/lang-missing` | medium | rebuild | `<html>` has no lang (3.1.1) |
| `a11y/duplicate-ids` | low | rebuild | The same id is used twice |

## Performance (`tools/audit/checks/performance.ts`)

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `perf/page-weight` | medium over 3 MB, high over 6 MB | rebuild | Total download size, per viewport |
| `perf/oversized-images` | medium | rebuild | Image over 2.5x its displayed width, or over 500 KB |
| `perf/image-format` | low | rebuild | JPEG or PNG over 150 KB |
| `perf/lazy-loading` | low | rebuild | Three or more below-the-fold images load eagerly |
| `perf/render-blocking` | medium | rebuild | A classic script in `<head>` without async/defer (noModule polyfills are ignored) |
| `perf/lcp` | medium over 2.5s, high over 4s | rebuild | Largest Contentful Paint |
| `perf/cls` | medium over 0.1, high over 0.25 | rebuild | Cumulative Layout Shift while loading |
| `perf/ttfb` | low | hosting | Server responds in over 800ms |
| `perf/fonts` | low | rebuild | More than 6 font files or over 300 KB of fonts |
| `perf/request-count` | low | rebuild | More than 100 requests |

## Reliability (`tools/audit/checks/reliability.ts`)

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `rel/page-status` | high | owner | The page itself returns 4xx/5xx (after retries) |
| `rel/console-errors` | medium | rebuild | JavaScript errors while loading |
| `rel/missing-files` | high | rebuild | The site's own files return errors |
| `rel/third-party-failures` | medium | rebuild | Third-party requests return errors |
| `rel/horizontal-scroll` | medium | rebuild | The page scrolls sideways on mobile |
| `rel/placeholder-links` | low | rebuild | `href="#"` or `javascript:` links |
| `rel/broken-links` | high | rebuild | Links to the site's own pages are broken (site-wide) |
| `rel/broken-external-links` | medium | owner | Links to other sites are broken |
| `rel/links-unverified` | low | owner | Sites that refuse automated checks (401/403/405/429/999, or 4xx from social networks). Check by hand. |

## Security (`tools/audit/checks/security.ts`)

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `sec/no-https` | high | hosting | Page served over plain HTTP |
| `sec/mixed-content` | high | rebuild | HTTPS page loads HTTP files |
| `sec/insecure-form` | high | rebuild | A form posts to an HTTP URL |
| `sec/headers` | medium without HSTS, else low | hosting | Missing HSTS, X-Content-Type-Options, CSP, Referrer-Policy or frame protection |
| `sec/vulnerable-library` | medium | rebuild | jQuery below 3.5.0, Bootstrap below 3.4.1, or Bootstrap 4.0.0 to 4.3.0 (published XSS advisories) |
| `sec/http-redirect` | medium | hosting | `http://` does not redirect to `https://` (site-wide) |

## Content (`tools/audit/checks/content.ts`)

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `content/placeholder` | high | owner | Lorem ipsum, "coming soon", "under construction", "your text here", TODO/TBD, example.com, `[insert ...]`, 555 phone numbers |
| `content/stale-copyright` | low | rebuild | The latest copyright year is older than last year |
| `content/thin-page` | low | owner | Under 120 words of visible text |

## Conversion (`tools/audit/checks/conversion.ts`)

Can a visitor act? A rebuild that looks right but hides the phone number or the main button still loses customers.

| Id | Severity | Fix | Fires when |
|---|---|---|---|
| `conversion/no-first-screen-action` | medium | rebuild | Home page only, per viewport: nothing in the first screen is a button, an action link (Call, Book, Get a quote, Visit, Shop...) or a phone or email link |
| `conversion/phone-not-tappable` | medium | rebuild | The text shows a phone number (written with separators, so years and prices do not count) and the page has no `tel:` link |
| `conversion/no-contact-path` | medium | owner | The page has no `tel:` or `mailto:` link, no form that is not a search (GET) form, and no link to a contact, booking or quote page |
| `conversion/local-details-unmarked` | low | rebuild | Home page only: the text shows a street address or phone number that no JSON-LD item gives as `address` or `telephone` (LocalBusiness and its subtypes, Organization) |

`npm run ship -- --forms netlify` (or `formspree:<id>`) makes the rebuild's forms deliver messages.

## Adding a check

1. Add a pure function to the right file in `tools/audit/checks/` that turns `PageFacts` (or `SiteFacts`) into `Issue`s.
2. If it needs a new fact, collect it in `tools/audit/audit-probe.ts` and add the field to `PageFacts` in `tools/audit/types.ts` and to the fixture in `tools/test/fixtures/page-facts.ts`.
3. Add a passing and a failing test, then add a row here (the docs test fails until you do).
