# Fixing audit issues in the rebuild

Every check id is described in `docs/audit-checks.md`. Common fixes:

| Issue | Fix in the rebuild |
|---|---|
| `a11y/img-alt` | Describe informative images; use `alt=""` for decorative ones. Ask the user if you cannot tell. |
| `a11y/contrast` | Keep the hue and darken the text (or lighten the background) until it meets the ratio in the report. This changes pixels; that is expected and worth it. |
| `a11y/target-size` | Add padding or `min-height: 44px` to the control, not bigger text. |
| `a11y/link-name`, `a11y/button-name` | `aria-label` on icon-only controls. |
| `a11y/field-label` | A real `<label for>` on every field. |
| `seo/title-*`, `seo/description-*` | Write per-page metadata; keep the source's wording where it is good. |
| `seo/heading-skip`, `seo/h1-*` | Fix the heading levels and keep the look with CSS. |
| `seo/canonical-missing` | Next.js: `alternates.canonical` in metadata. HTML: `<link rel="canonical">`. |
| `seo/robots-missing`, `seo/sitemap-missing` | `npm run seo-files -- <site> --origin https://<domain>` |
| `perf/oversized-images`, `perf/image-format` | Re-export at about 2x the displayed size as WebP or AVIF, with `srcset` for large images. |
| `perf/lazy-loading` | `loading="lazy"` below the first screen. |
| `perf/render-blocking` | Do not port the blocking script; rebuild its behaviour, or load it with `defer`. |
| `rel/console-errors`, `sec/vulnerable-library` | Do not port the script; rebuild the behaviour it provided. |
| `content/stale-copyright` | Render the year automatically. |
| `conversion/phone-not-tappable` | Wrap each shown number in `<a href="tel:+<country><number>">`, keeping the text and look. |
| `conversion/local-details-unmarked` | A JSON-LD block (LocalBusiness, or a subtype such as Restaurant or HardwareStore) with the name, address, telephone and hours exactly as the page shows them. Invisible, so the compare score does not change. |
| `conversion/no-first-screen-action` | Usually the source has the same gap: list it for the owner. If the source has a button there and the rebuild lost it (often a mobile menu that hides it), restore it. |
| `conversion/no-contact-path` | Owner item: ask which contact method they want. Never invent a phone number or email. If they want a form, build it and ship with `--forms`. |

Items marked **hosting** (headers, redirects, response time) go in the deploy config. On Vercel that is `vercel.json` "headers" and "redirects"; on Render, the static site's settings. Items marked **owner** go in the delivery notes as questions for the client. Never invent copy, prices or facts to close an "owner" item.

Check your work with `npm run build && npm run preview` then `npm run audit -- --rebuild <site>`.
