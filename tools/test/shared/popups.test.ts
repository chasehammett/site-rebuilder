// Runs in a real browser: popup handling depends on layout and computed styles.
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clearedPopups, clearPopups } from "../../shared/browser.ts";

const PAGE = `<!doctype html><html><head><style>
  html, body { margin: 0; overflow: hidden; height: 100%; }
  header { position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #eee; }
  main { height: 4000px; padding-top: 60px; }
  .cookie-banner { position: fixed; bottom: 0; left: 0; right: 0; height: 200px; background: #fff; }
  .newsletter-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.5); }
  .newsletter { position: fixed; top: 20%; left: 20%; width: 60%; height: 50%; background: #fff; }
</style></head><body>
  <header>Shop</header>
  <main><h1>Real page</h1></main>
  <div class="cookie-banner"><button onclick="window.choice='accept'">Accept</button><button onclick="window.choice='decline';this.parentElement.remove()">Decline</button></div>
  <div class="newsletter-backdrop"></div>
  <div class="newsletter" role="dialog" aria-label="Newsletter signup"><button aria-label="Close" onclick="this.parentElement.remove()">×</button><input placeholder="Email"></div>
</body></html>`;

const CANVAS_SITE = `<!doctype html><html><head><style>html, body { margin: 0; overflow: hidden; height: 100%; } #webgl-overlay { position: fixed; inset: 0; background: #123; }</style></head>
<body><canvas id="webgl-overlay"></canvas><main><h1>3D site</h1></main></body></html>`;

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

describe("clearPopups", () => {
  it("declines cookies, closes the newsletter popup, removes its backdrop and unlocks scrolling", async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent(PAGE);
    await clearPopups(page);
    const state = await page.evaluate(() => ({
      choice: (window as unknown as { choice?: string }).choice,
      dialog: Boolean(document.querySelector('[role="dialog"]')),
      backdrop: getComputedStyle(document.querySelector(".newsletter-backdrop")!).display,
      header: getComputedStyle(document.querySelector("header")!).display,
      overflow: getComputedStyle(document.body).overflowY,
    }));
    expect(state).toEqual({ choice: "decline", dialog: false, backdrop: "none", header: "block", overflow: "visible" });
    expect(clearedPopups(page).join(" | ")).toMatch(/closed Decline .*closed Close \(Newsletter signup\).*hid newsletter-backdrop/);
    await page.close();
  }, 30_000);

  it("leaves a full-screen canvas site and its scroll lock alone", async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent(CANVAS_SITE);
    await clearPopups(page);
    expect(await page.evaluate(() => [getComputedStyle(document.querySelector("canvas")!).display, getComputedStyle(document.body).overflowY])).toEqual(["block", "hidden"]);
    expect(clearedPopups(page)).toEqual([]);
    await page.close();
  }, 30_000);
});
