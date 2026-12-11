// Browser plumbing shared by every command: viewports, loading a page the way
// a visitor would, full-page screenshots and scroll frames.

import { chromium, type Browser, type BrowserContext, type Page, type Response } from "playwright";
import { createHash } from "node:crypto";
import { BLOB_TRACKER } from "../capture/blob-media.ts";
import { scrollStops } from "./geometry.ts";

export interface Viewport {
  name: string;
  width: number;
  height: number;
  mobile: boolean;
}

export const VIEWPORTS: Viewport[] = [
  { name: "mobile", width: 390, height: 844, mobile: true },
  { name: "tablet", width: 768, height: 1024, mobile: true },
  { name: "desktop", width: 1440, height: 900, mobile: false },
  { name: "wide", width: 1920, height: 1080, mobile: false },
];

export function pickViewports(list?: string): Viewport[] {
  if (!list) return VIEWPORTS;
  const names = list.split(",").map((s) => s.trim());
  const picked = VIEWPORTS.filter((v) => names.includes(v.name));
  if (picked.length !== names.length) throw new Error(`Unknown viewport in "${list}". Use: ${VIEWPORTS.map((v) => v.name).join(", ")}`);
  return picked;
}

/** Pages taller than this are captured to this height; canvas diffing gets unreliable beyond it. */
/** Tallest full-page screenshot taken (memory and image-size limit). */
export const MAX_HEIGHT = 12000;
/** How far visitor frames and the lazy-load warm-up scroll: effectively the whole page. */
export const PAGE_MAX_HEIGHT = 60000;
/** Frames per page and viewport; long pages get evenly spaced frames instead of being cut off. */
export const MAX_FRAMES = 32;

export async function launch(): Promise<Browser> {
  return chromium.launch();
}

export async function newContext(browser: Browser, vp: Viewport, deviceScaleFactor = 1): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor,
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
    ignoreHTTPSErrors: false,
  });
  await ctx.addInitScript(BLOB_TRACKER);
  return ctx;
}

/**
 * Navigate and insist on a successful response, retrying once: proxies and
 * CDNs occasionally return a transient 5xx, and measuring an error page would
 * produce confident nonsense.
 */
export async function gotoChecked(page: Page, url: string, label: string): Promise<Response> {
  let status = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await page.goto(url, { waitUntil: "load", timeout: 60_000 }).catch(() => null);
    status = res?.status() ?? 0;
    if (res && (res.ok() || (status >= 400 && status < 500))) return res;
    await page.waitForTimeout(2000 * attempt);
  }
  throw new Error(`Could not load ${url} at ${label} (${status ? `HTTP ${status}` : "network error"}) after 3 attempts. Nothing was measured.`);
}

/**
 * Load a page the way a visitor would: wait for the network, scroll to the
 * bottom with real wheel input (triggers lazy images, reveal animations and
 * smooth-scroll libraries), return to the top, then wait for fonts and images.
 * Returns the HTTP status of the page.
 */
export async function openAndSettle(page: Page, url: string, vp: Viewport, alreadyLoaded = false): Promise<number> {
  const status = alreadyLoaded ? 200 : (await gotoChecked(page, url, vp.name)).status();
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
  await page.mouse.move(vp.width / 2, vp.height / 2);
  const step = Math.round(vp.height * 0.7);
  for (let y = 0, guard = 0; guard < 400; guard++) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    if (y >= Math.min(height, PAGE_MAX_HEIGHT)) break;
    await page.mouse.wheel(0, step);
    await page.waitForTimeout(120);
    y += step;
  }
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    await document.fonts.ready;
    const pending = [...document.images].filter((img) => !img.complete);
    await Promise.all(
      pending.map((img) => new Promise((resolve) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
        setTimeout(resolve, 4000);
      })),
    );
  });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  return status;
}

export interface FullShot {
  png: Buffer;
  /** Document height before the screenshot. */
  scrollHeight: number;
  /** Height of the captured image. Differs from scrollHeight on vh-driven layouts, where full-page capture distorts the page. */
  imageHeight: number;
}

export async function fullScreenshot(page: Page): Promise<FullShot> {
  const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  const width = page.viewportSize()?.width ?? 1440;
  const png = await page.screenshot({
    fullPage: true,
    animations: "disabled",
    caret: "hide",
    clip: scrollHeight > MAX_HEIGHT ? { x: 0, y: 0, width, height: MAX_HEIGHT } : undefined,
  });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  return { png, scrollHeight, imageHeight: png.readUInt32BE(20) };
}

export interface Frame {
  y: number;
  png: Buffer;
  /** Visible text at this scroll position. */
  text: string;
}

export function frameStops(scrollHeight: number, viewportHeight: number, maxFrames = MAX_FRAMES): number[] {
  return scrollStops(scrollHeight, viewportHeight, maxFrames, PAGE_MAX_HEIGHT);
}

/**
 * Pages that scroll with JavaScript instead of the browser (WebGL sites, smooth
 * scroll libraries in virtual mode): the document is one screen tall and wheel
 * input moves the content.
 */
export function isVirtualScroll(scrollHeight: number, viewportHeight: number): boolean {
  return scrollHeight <= viewportHeight + 2;
}

/**
 * Frames for a virtual-scroll page, driven by real wheel input one screen at a
 * time. Frame y is the wheel distance travelled. With stopWhenStill, stops
 * after two steps that change nothing (the end of the content); without it,
 * always takes `count` frames so a rebuild can be filmed step for step.
 */
export async function wheelFrames(page: Page, vp: Viewport, count = MAX_FRAMES, stopWhenStill = true): Promise<Frame[]> {
  await page.mouse.move(vp.width / 2, vp.height / 2);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -vp.height * 2); // back to the top
  await page.waitForTimeout(1500);
  const frames: Frame[] = [];
  let last = "";
  let still = 0;
  for (let i = 0; frames.length < count; i++) {
    if (i > 0) {
      await page.mouse.wheel(0, vp.height);
      await page.waitForTimeout(800); // virtual scroll eases toward its target
    }
    const png = await page.screenshot({ animations: "disabled", caret: "hide" });
    const hash = createHash("sha1").update(png).digest("hex");
    if (stopWhenStill && hash === last) {
      if (++still >= 2) break;
      continue;
    }
    still = 0;
    last = hash;
    frames.push({ y: i * vp.height, png, text: await page.evaluate(() => document.body.innerText) });
  }
  return frames;
}

/**
 * Viewport-sized screenshots at given scroll positions: exactly what a visitor
 * sees, including pinned/sticky scenes that full-page screenshots flatten.
 */
export async function scrollFrames(page: Page, stops: number[]): Promise<Frame[]> {
  const frames: Frame[] = [];
  for (const y of stops) {
    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
    await page.waitForTimeout(300);
    const png = await page.screenshot({ animations: "disabled", caret: "hide" });
    frames.push({ y, png, text: await page.evaluate(() => document.body.innerText) });
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  return frames;
}
