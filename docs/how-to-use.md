# How to use site-rebuilder

A step-by-step guide. Pick the job you want to do, follow its steps, and read the file it points you to at the end. Every command runs from the repo folder.

Only use it on sites you own or have permission to copy.

## One-time setup

1. Install [Node.js](https://nodejs.org) 22.18 or newer.
2. In the repo folder:

   ```bash
   npm install
   npm run browsers
   ```

   The second command downloads the browser the tools use (once).

3. Optional: try everything on the included demo first. It runs entirely on your computer: [examples/harbor-hardware/README.md](../examples/harbor-hardware/README.md).

### Site names

Each site gets a short name made from its address, used in later commands and folder names: `https://www.joes-pizza.com` becomes `joes-pizza-com`. The first command you run prints it.

## What do you want to do?

| I want to... | Go to |
| --- | --- |
| Find out what is wrong with a website | [1. Check a site for problems](#1-check-a-site-for-problems) |
| Get a working copy of a site on my computer | [2. Make an offline copy](#2-make-an-offline-copy) |
| Rebuild a site as clean, fixed code | [3. Rebuild a site](#3-rebuild-a-site) |
| Put the rebuilt site online | [4. Publish the rebuild](#4-publish-the-rebuild) |

## 1. Check a site for problems

```bash
npm run audit -- https://www.joes-pizza.com --crawl
```

`--crawl` follows the site's links and checks up to 25 pages. Leave it out to check just the one page, or list the exact pages you want:

```bash
npm run audit -- https://www.joes-pizza.com https://www.joes-pizza.com/menu --site joes-pizza-com
```

**Read:** `research/joes-pizza-com/audit.md`. Each issue says how serious it is, which pages have it, how to fix it, and who fixes it: the site's code, the hosting, or the owner (for example, adding more text).

The 57 checks are listed in [audit-checks.md](audit-checks.md).

## 2. Make an offline copy

A copy that runs the site's own code, so it behaves like the real thing: menus, animations, videos.

```bash
npm run mirror -- https://www.joes-pizza.com
npm run mirror-serve -- joes-pizza-com --fill
```

Then open **http://localhost:4100** in your browser. Stop it with Ctrl+C.

- `--fill` downloads anything the copy is still missing the first time the page asks for it.
- Always open the copy through `mirror-serve`, not by double-clicking the files: the server fills in its own address so the site's scripts work.
- Add `--crawl` to the first command to copy more than one page.

**Read:** `mirror/joes-pizza-com/MIRROR.md` lists what was copied, what still loads from other sites (analytics, maps, chat widgets), and what cannot work offline (contact forms, logins, checkout).

**Check how close it is** (optional, with `mirror-serve` still running):

```bash
npm run capture -- https://www.joes-pizza.com --viewports mobile,desktop
npm run compare -- joes-pizza-com --local http://localhost:4100
```

## 3. Rebuild a site

This turns the site into new, clean code with its problems fixed, and measures how close the result looks.

### With Claude Code (easiest)

Open the repo in Claude Code and type:

```
/rebuild https://www.joes-pizza.com
```

It runs every step below on its own: it measures the site, builds the pages section by section, and compares and fixes them. If a section stops improving after two tries, it names what is still different and moves on. When it finishes it reports the scores, what it fixed, and what is left.

### By hand

1. **Measure the site** (screenshots, fonts, colors, images, text, animations) and check it for problems:

   ```bash
   npm run capture -- https://www.joes-pizza.com --crawl
   ```

   Read `research/joes-pizza-com/pages/home/brief.md` first: it describes the page section by section.

2. **Get a work order for each section:**

   ```bash
   npm run plan -- joes-pizza-com
   ```

   Add `--target html` for plain HTML files instead of Next.js.

3. **Build the pages.** Start the dev server and work through the work orders:

   ```bash
   npm run dev        # Next.js, http://localhost:3000
   npm run dev:html   # plain HTML instead; the browser reloads on every save
   ```

4. **Score it against the real site:**

   ```bash
   npm run compare -- joes-pizza-com --all
   ```

   **Read:** `research/joes-pizza-com/compare-summary.md`, then each page's `compare/latest/report.md`. It ranks the sections that differ most and saves images with the differences in red. Fix the worst section, compare again, and repeat until it says PASS.

5. **Change the words and pictures yourself** (optional). No code needed:

   ```bash
   npm run edit                     # Next.js; opens on http://localhost:3000
   npm run edit -- --target html    # plain HTML
   ```

   Open http://localhost:3000, press **Edit** in the bottom-right corner, then click any text and type, or click a picture to pick a replacement from your computer. Press **Save** and the change is written into the project's files; the page reloads with it. **Discard** undoes everything since the last save. Links and buttons do nothing while **Edit** is on, so you can click inside them.

   Each change is put back exactly where it came from. If the tool can't tell where a piece of text lives (it appears twice, or a script writes it), it says so after saving and leaves that file alone; change it by hand or ask your agent. Your agent can do the same from a description: `/edit make the headline say "Maui's hardware store"`.

## 4. Publish the rebuild

1. **Build and finish it:**

   ```bash
   npm run build
   npm run ship -- joes-pizza-com --origin https://www.joes-pizza.com
   ```

   For plain HTML, use `npm run export:html` instead of `npm run build`, and add `--target html` to `ship`.

   `ship` makes images smaller for phones, adds redirects so old links keep working, writes the security and caching settings for your host, adds a sitemap, and stops with an error if any link inside the site is broken.

   Two optional extras:

   - **Working forms:** add `--forms netlify` if you host on Netlify, or `--forms formspree:<id>` with the id from your form's address at formspree.io (`https://formspree.io/f/<id>`). Contact forms then deliver messages, with a hidden field that catches spam bots and a thank-you message in place of the form. Search boxes are left alone.
   - **Visitor counts:** add `--analytics` with one of `plausible:<pa-id>` (the `pa-...` part of the script address Plausible gives you), `umami:<website id>`, `cloudflare:<token>` or `vercel`. The snippet goes on every page.

2. **Prove the problems are fixed:**

   ```bash
   npm run preview
   npm run audit -- --rebuild joes-pizza-com
   ```

   **Read:** `research/joes-pizza-com/audit-rebuild.md`: what was fixed, what is left, and anything new. Anything under "New in the rebuild" should be fixed before going live.

3. **Upload** the `out/` folder (Next.js) or `dist/html/` (plain HTML) to your host. Netlify and Cloudflare Pages read the `_headers` and `_redirects` files `ship` put in that folder. On Vercel, uploading the folder works as is; if Vercel builds from your repo instead, copy `out/vercel.json` to the repo root. Details: [shipping.md](shipping.md#hosting-notes).

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `Executable doesn't exist` or a browser error | Run `npm run browsers`. |
| `command not found: npm` | Install Node.js 22.18 or newer. |
| A page in the copy or rebuild looks blank or broken | Open your browser's console (F12) and look for red errors; the compare report also lists them under health. |
| Compare says FAIL but the pages look the same | Check the report's health section: failed analytics requests and similar count as failures on purpose. |
| A page scores lower than you expect | Compare the live site with itself to find the best possible score: `npm run compare -- joes-pizza-com --local https://www.joes-pizza.com`. Sites that pick content per visitor (A/B tests, rotating heroes) or run 3D physics can't match themselves either. See [heavy-site-tests.md](heavy-site-tests.md). |
| The capture shows a popup or cookie banner | The tools close them before measuring and list what they closed in the capture's problems. A popup with an unusual close button may stay open; tell your agent or rebuild it from the frames. |
| Capturing is very slow | 3D sites render without a graphics card here and can take 10 minutes. Use `--viewports mobile,desktop` to capture two screen sizes instead of four. |
| `ship` says "broken link" | It lists the page and the link. Fix the link or add the missing page, then build and ship again. |

All commands and options: `npm run help`.
