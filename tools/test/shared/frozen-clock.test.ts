// Runs in a real browser: the frozen clock is Playwright's.
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freezeClock, FrozenClockStuck, installClock, settle } from "../../shared/browser.ts";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });

/** Open html as a real https page, so init scripts (the frozen clock) run as they do on a site. */
async function open(html: string): Promise<Page> {
  const page = await browser.newPage();
  await installClock(page);
  await page.route("https://test.local/**", (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto("https://test.local/");
  return page;
}
afterAll(async () => { await browser.close(); });

describe("frozen clock", () => {
  it("gives the same time and random numbers on every load", async () => {
    const read = async (): Promise<unknown> => {
      const page = await open("<p>x</p>");
      await freezeClock(page);
      await settle(page, 500);
      const out = await page.evaluate(() => [Date.now(), Math.random(), crypto.getRandomValues(new Uint8Array(4)).join(","), crypto.randomUUID().length]);
      await page.close();
      return out;
    };
    expect(await read()).toEqual(await read());
  }, 30_000);

  it("keeps video from playing", async () => {
    const page = await open("<video autoplay muted></video>");
    expect(await page.evaluate(async () => { const v = document.querySelector("video")!; await v.play(); return v.paused; })).toBe(true);
    await page.close();
  }, 30_000);

  it("gives up on a page that busy-waits on time instead of hanging", async () => {
    const page = await open(`<script>setTimeout(function spin() { const t = performance.now(); while (performance.now() - t < 5) {} setTimeout(spin, 0); }, 10);</script>`);
    const started = Date.now();
    // The loop can trap the pause itself or the first step; the watchdog must fire either way.
    await expect((async () => { await freezeClock(page); await settle(page, 300); })()).rejects.toBeInstanceOf(FrozenClockStuck);
    expect(Date.now() - started).toBeLessThan(40_000);
    await page.close().catch(() => undefined);
  }, 60_000);
});
