# Demo: Harbor & Pine Hardware

A fictional hardware store page for trying site-rebuilder without touching a real site.

- `source/` is the "live site". It has problems planted in it on purpose: a heading that is not an `<h1>`, an image with no alt text, an icon link with no label, low-contrast footer text, small mobile tap targets, and no meta description, canonical, favicon or social tags.
- `rebuild/` is a rebuild of it that keeps the look and fixes those problems. Every section carries `data-clone-section` so compare can score it section by section.

## Run it

Use three terminals, from the repo root:

```bash
node tools/export/serve.ts --dir examples/harbor-hardware/source --port 5001     # the "live site"
node tools/export/serve.ts --dir examples/harbor-hardware/rebuild --port 5002    # the rebuild
```

```bash
npm run capture -- http://localhost:5001/ --site harbor-hardware --viewports mobile,desktop
npm run compare -- harbor-hardware --local http://localhost:5002 --viewports mobile,desktop --threshold 0.05
npm run audit -- --rebuild harbor-hardware --local http://localhost:5002
```

Expected results:

- **Capture** finds 5 sections and writes the brief, specs, copy and audit to `research/harbor-hardware/`.
- **Audit** flags every planted problem.
- **Compare** scores about 99.8% on mobile and 99.9% on desktop.
- **Audit --rebuild** reports 10 issues fixed, 4 still present and 0 new.

Then finish the rebuild for production. `ship` writes into the folder it is given, so copy the rebuild into `dist/` (ignored by git) first:

```bash
cp -r examples/harbor-hardware/rebuild dist/harbor
node tools/export/serve.ts --dir dist/harbor --port 5002    # restart the rebuild server on the copy
npm run ship -- harbor-hardware --dir dist/harbor --origin https://www.harborandpine.example
npm run audit -- --rebuild harbor-hardware --local http://localhost:5002
```

- **Ship** writes `vercel.json`, `_headers`, `_redirects`, `robots.txt` and `sitemap.xml`, and finds no broken links. The demo's images are SVG, so there is nothing to resize. The pages themselves are unchanged.
- **Audit --rebuild** now reports 12 fixed, 2 still present (thin content and no way to get in touch, both for the owner) and 0 new.

To try the editor on the rebuild, copy it first (Save writes into the files): `cp -r examples/harbor-hardware/rebuild dist/harbor-edit && npm run edit -- --dir dist/harbor-edit`, then open http://localhost:3000 and press **Edit**.

To see compare catch a mistake, change `.services { padding: 64px ... }` in `rebuild/index.html` to `96px` and run compare again. The services section jumps to the top of "Fix next", with its diff image.
