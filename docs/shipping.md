# Shipping a build

`npm run ship` finishes a build for production. It runs on the finished build folder and changes nothing else in the repo:

```bash
npm run build && npm run ship -- <site> --origin https://www.example.com              # Next.js, writes into out/
npm run export:html && npm run ship -- <site> --target html --origin https://...      # plain HTML, writes into dist/html/
npm run ship -- <site> --dir path/to/any/build                                         # any static folder
npm run ship -- <site> --forms netlify --analytics plausible:pa-XXXXX                  # plus working forms and visitor counts
```

The site argument and `--origin` are optional. Without a site there are no redirects or sitemap; everything else still runs. The report goes to `research/<site>/ship-report.md`. The exit code is 1 if any internal link is broken, which is why CI runs `ship` before `verify`.

## What it does

| Step | What happens | Why |
|---|---|---|
| Responsive images | Opens every built page at mobile and desktop and measures how wide each image really renders and where. Writes WebP versions to `_img/` at the widths visitors need: 1x and 2x on desktop, 1x to 3x on phones. Adds `srcset`, `sizes`, `width`/`height`, `loading="lazy"` below the first screen, and `fetchpriority="high"` on the main image. | The rebuild keeps the source's full-size images. On the photo test, a desktop or 3x phone visit went from 12 MB of images to about 50 KB. |
| Image preloads | Adds `imagesrcset`/`imagesizes` to `<link rel="preload" as="image">`. | Next.js and React 19 write these for the main images. Without the change they still download the full original. |
| Next.js navigation | Adds the same attributes to plain `<img>` elements and image preload hints in the `.txt` payloads Next uses for in-app navigation. | Otherwise only the first page a visitor opens would get the small images. |
| Redirects | Every captured page whose path changed (`/about-us.php` became `/about/`) gets a 301, plus a small fallback page at the old path. | Old links and search rankings keep working after the move. |
| Hosting files | `vercel.json` (Vercel) and `_headers` + `_redirects` (Netlify, Cloudflare Pages): security headers, a one-year immutable cache for hashed files, no caching for HTML. | Clears the audit's security-header items. Hashed files never need re-downloading. |
| robots.txt, sitemap.xml | Written from the captured page list when `--origin` is given and the build has none. | Same output as `npm run seo-files`, without touching your source folders. |
| Forms (`--forms`) | Adds `_ship/forms.js` to every page that has a form. It sends each form (search and GET forms excepted) to Netlify Forms or Formspree with `fetch`, then shows a thank-you or error message in place of a page change. A hidden field added after load catches bots. For Netlify it also writes `__forms.html`, a hidden copy of every form and field, and posts to that file. | The form markup is not changed, so React keeps owning Next.js forms. Netlify registers forms by scanning static HTML at deploy time, and its docs require JavaScript and Next.js forms to post to such a static file. Fields with no `name` are sent under their id or label, by the same rule in both files. |
| Analytics (`--analytics`) | Adds the provider's snippet to the end of every page's `<head>`, between `ship:analytics` markers so a second run replaces it. | One flag instead of editing every page. Snippets follow each provider's install docs: Plausible's per-site script (October 2025 format; a plain domain gives the older `data-domain` snippet), Umami Cloud or your own Umami URL, Cloudflare's beacon, Vercel's `/_vercel/insights/script.js`. |
| Link check | Every `href`, `src` and `srcset` that points inside the site must resolve to a file or a redirect. Paths the host answers itself (`/_vercel/...`) are skipped. | Catches a renamed route or missing asset before visitors do. |

`npm run export:html` also gives the site's own CSS and JS content-hashed names under `assets/` and minifies the CSS. The minifier is deliberately conservative: it never touches strings or `url()`, and keeps the space in `a :hover`, which means something different from `a:hover`.

## Rules it follows

- **Never makes anything worse.** A WebP version that is not smaller than the original is dropped, and the image is left as it was. Attributes the author already set (`srcset`, `loading`, `width`) win. SVG and GIF are left alone.
- **Measured, not configured.** `sizes` and the widths come from the layout at real viewports, so there is nothing to tune per image. The widths are worked out from the same `sizes` value the browser reads, so rounding never pushes a phone onto a bigger file.
- **Fast on repeat runs.** Encoded files are cached in `.cache/images/` by content hash. A second run only encodes images that changed.
- **No new dependencies.** Encoding uses Chromium's own WebP encoder through Playwright, which the project already has.
- **Safe for Next payloads.** Payload rows are parsed with their real format, including length-prefixed text rows. If any row that needs changing does not parse, the file is left as it was.

## Hosting notes

- **Vercel:** if Vercel builds the project from the repo, copy `out/vercel.json` to the repo root. When deploying the folder itself, it already works as is.
- **Netlify:** its `_redirects` does not override a file that exists, so old URLs get the fallback page there. That page is an instant redirect with a canonical link, which search engines treat as a move.
- **Forms:** with `--forms netlify`, turn on form detection once in the Netlify dashboard (Forms); submissions only work on Netlify. With Formspree, the first message asks you to confirm the form by email. Forms that only exist after JavaScript runs are not in the built HTML, so ship cannot see their fields; give their inputs a `name` that matches a static form or rebuild them as static markup.
- **Analytics:** Vercel's counts only appear on Vercel, after turning on Web Analytics for the project.
- **Any other static host:** the fallback pages still redirect. Set the headers from `_headers` in the host's own settings.

The local servers (`npm run preview`, `dev:html`, `mirror-serve`) apply `_headers` and `_redirects` the way a host does. That lets `npm run audit -- --rebuild` check the security headers against what the server actually sends. The other hosting checks, such as HTTPS, are still skipped on localhost.

`npm run dev:html` reloads the browser whenever a file in `html/` changes.

## Where the ideas came from

Working forms, analytics, the conversion checks in the audit and `npm run edit` are ideas from website builders such as [Webild](https://webild.io), rebuilt here from scratch: none of their code or templates is used.

These features are taken from [Hugo](https://gohugo.io), rebuilt for this project rather than added as a dependency:

| Hugo | Here |
|---|---|
| Image processing and render hooks | Responsive images, with widths measured from the real layout instead of set in templates |
| Resource cache | `.cache/images/` |
| `aliases` | Redirects and fallback pages from the captured URLs |
| Fingerprinting and minify | `export:html` hashed names and CSS minify |
| `ref`/`relref` errors | The broken-link check |
| Server headers config and `hugo server` live reload | Local servers apply `_headers`/`_redirects`; `dev:html` live reload |
