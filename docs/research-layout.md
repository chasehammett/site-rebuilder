# Where capture output lives

All paths are decided in one file, `tools/shared/research-paths.ts`.

```
research/<site>/                       one folder per source site, e.g. example-com
├── site.json                          captured pages: source URL, page slug, local route
├── audit.md / audit.json              site-wide audit: every issue across all pages
├── audit-rebuild.md                   rebuild vs source: fixed / still present / new
├── compare-summary.md                 latest compare --all, one row per page
├── scripts.md / scripts.json          every script and data file: role, loading, what to do with it
├── source-scripts/                    copies of those scripts and data files, for reading (not committed);
│                                      files with no extension get one from their content (.js, .json, .txt)
├── source-css/                        the source's stylesheets, for reference only
└── pages/<page>/                      one folder per page: home, contact, services-websites
    ├── brief.md                       START HERE: sections, scenes, type, color, layout, behaviour, metadata
    ├── content.md                     verbatim copy, links and images per section
    ├── specs.md                       hover states, then box, font, color, padding, radius of every key element
    ├── fonts.css                      @font-face rules pointing at the downloaded font files
    ├── audit.md / audit.json          issues on this page
    ├── audit-rebuild.md               this page's rebuild vs source
    ├── capture.json                   everything above as data, plus the asset map
    ├── source.html                    the rendered source HTML, for reference
    ├── screens/
    │   ├── full/<viewport>.png        full-page screenshots, first 12,000px (unreliable on vh layouts; see brief)
    │   ├── frames/<viewport>-NN-yY.png   what a visitor sees, top to bottom: one screen apart, or up to
    │   │                              32 evenly spaced frames on long pages; wheel-driven on pages
    │   │                              that scroll with JavaScript
    │   └── sections/<viewport>-sNN.png   one crop per section (desktop, mobile)
    ├── sections/                      work orders from `npm run plan`
    │   ├── README.md                  who owns which file
    │   └── sNN-<name>.md              one per section
    └── compare/
        ├── latest/report.md           latest page compare, with diff images
        ├── section-sNN/report.md      latest single-section compare
        └── history.md                 one line per compare run: is the score moving?

public/sites/<site>/                   assets the rebuild serves at /sites/<site>/...
├── images/  fonts/  media/  files/    every file the pages loaded, named by URL, typed by bytes
└── sequences/<page>-<viewport>-sceneN/frame-001.webp ...   recorded canvas animations
```

mirror/<site>/                         `npm run mirror`: working offline copy at the original paths
├── _ext/<host>/                       files from the site's CDNs (see workflow.md, Mirror)
├── MIRROR.md                          pages, files, copied CDNs, third-party dependencies, what needs a server
└── mirror.json                        origin, pages and copied CDN hosts, used by mirror-serve

Viewports are mobile 390px, tablet 768px, desktop 1440px and wide 1920px.

## What to commit in a clone project

Commit `research/<site>/` (minus screenshots and compare runs, which `.gitignore` excludes) and `public/sites/<site>/`. The rebuild needs the assets, and CI needs `site.json` and the source audit.
