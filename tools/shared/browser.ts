// Browser plumbing shared by every command: viewports, loading a page the way
// a visitor would, full-page screenshots and scroll frames.

import { chromium, type Browser, type BrowserContext, type Page, type Response } from "playwright";
import { createHash } from "node:crypto";
import { BLOB_TRACKER } from "../capture/blob-media.ts";
import { scrollStops } from "./geometry.ts";
import { inPageClosePopups, inPageHidePopups } from "./page-probes.ts";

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
const popupsCleared = new WeakMap<Page, string[]>();

/** What clearPopups closed or hid on this page (for the capture's problem list). */
export const clearedPopups = (page: Page): string[] => popupsCleared.get(page) ?? [];

/** Close cookie banners and popups so the page underneath is what gets measured (see page-probes.ts). */
export async function clearPopups(page: Page): Promise<void> {
  const closed = await page.evaluate(inPageClosePopups).catch(() => [] as string[]);
  if (closed.length) await page.waitForTimeout(700);
  const hidden = await page.evaluate(inPageHidePopups, closed.length > 0).catch(() => [] as string[]);
  if (closed.length || hidden.length) {
    popupsCleared.set(page, [...clearedPopups(page), ...closed.map((c) => `closed ${c}`), ...hidden.map((h) => `hid ${h}`)]);
  }
}

export async function openAndSettle(page: Page, url: string, vp: Viewport, alreadyLoaded = false): Promise<number> {
  const status = alreadyLoaded ? 200 : (await gotoChecked(page, url, vp.name)).status();
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
  // Popups often appear a moment after load; clear them before scrolling and again after.
  await page.waitForTimeout(1200);
  await clearPopups(page);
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
  await clearPopups(page);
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

// ---------------------------------------------------------------------------
// Frozen clock. Live animations (WebGL scenes, looping videos, tickers) never
// look the same twice, so two screenshots of the same page differ even when
// nothing is wrong. With a frozen clock both pages start from the same fake
// time, are paused at the same moment, and are stepped forward by exactly the
// same amounts; videos are paused on the same frame.

const FROZEN_START = Date.UTC(2026, 0, 1);
const FROZEN_AT = FROZEN_START + 10 * 60_000; // late enough that loading has finished on any page
const frozen = new WeakSet<Page>();

/**
 * Thrown when a page stops responding on the frozen clock. Code that waits for
 * time to pass in a loop (while (performance.now() < t) {}) never finishes when
 * time does not move. Callers film such pages on the live clock instead.
 */
export class FrozenClockStuck extends Error {}

const STEP_DEADLINE_MS = 20_000;

/** Run one frozen-clock step, giving up if the page does not answer in time. */
async function frozenStep<T>(page: Page, step: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new FrozenClockStuck(`page stopped responding on the frozen clock (${what})`)), STEP_DEADLINE_MS); });
  try {
    const out = await Promise.race([step, deadline]);
    // The step can return while the page's own code is stuck; make sure it still answers.
    await Promise.race([page.evaluate(() => 1), deadline]);
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call before the page loads: fake Date, performance.now, timers and
 * requestAnimationFrame, make Math.random repeatable (particles and shapes
 * scattered randomly land in the same places on both pages), and keep video
 * and audio from playing. Playback runs on real time, which the fake clock
 * does not reach: a slideshow that moves on when a video ends would otherwise
 * be on a different slide on each page.
 */
export async function installClock(page: Page): Promise<void> {
  await page.clock.install({ time: FROZEN_START });
  await page.addInitScript(() => {
    let seed = 0x2f6b1d3a;
    Math.random = () => {
      // mulberry32: small, fast, and the same sequence on every load
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // A/B tests and visitor IDs often use crypto randomness: make it repeatable too.
    const next = Math.random;
    crypto.getRandomValues = function <T extends ArrayBufferView | null>(array: T): T {
      if (array) {
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(next() * 256);
      }
      return array;
    };
    crypto.randomUUID = () => {
      const h = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` as `${string}-${string}-${string}-${string}-${string}`;
    };
    HTMLMediaElement.prototype.play = function () {
      return Promise.resolve();
    };
    document.addEventListener("play", (e) => (e.target as HTMLMediaElement).pause(), true); // autoplay attribute
  });
}

/** Call once the page has loaded: jump to the shared moment and stop time. */
export async function freezeClock(page: Page): Promise<void> {
  await frozenStep(page, page.clock.pauseAt(FROZEN_AT), "pausing");
  frozen.add(page);
}

/**
 * Let `ms` pass: fake time on a frozen page (exactly the same on both sides),
 * real time otherwise. fastForward jumps the clock and fires each due timer at
 * most once; runFor would fire every timer in between, and never finishes on a
 * page that keeps rescheduling zero-delay timers.
 */
export async function settle(page: Page, ms: number): Promise<void> {
  if (frozen.has(page)) await frozenStep(page, page.clock.fastForward(ms), `stepping ${ms} ms`);
  else await page.waitForTimeout(ms);
}

/** On a frozen page, pause every video on the same frame before a screenshot. */
async function holdMedia(page: Page): Promise<void> {
  if (!frozen.has(page)) return;
  // The page's own setTimeout is fake (and stopped) here, so the time limit lives on the Node side.
  const seek = page.evaluate(() => Promise.all([...document.querySelectorAll("video")].map((v) => new Promise<void>((done) => {
    v.pause();
    const target = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(1, v.duration / 4) : 0;
    if (v.readyState < 1 || Math.abs(v.currentTime - target) < 0.01) return done();
    v.addEventListener("seeked", () => done(), { once: true });
    v.currentTime = target;
  })))).catch(() => undefined);
  await Promise.race([seek, new Promise((done) => setTimeout(done, 4000))]);
  await frozenStep(page, page.clock.fastForward(50), "redrawing video"); // let WebGL redraw video textures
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
  await settle(page, 1500);
  const frames: Frame[] = [];
  let last = "";
  let still = 0;
  for (let i = 0; frames.length < count; i++) {
    if (i > 0) {
      await page.mouse.wheel(0, vp.height);
      await settle(page, 800); // virtual scroll eases toward its target
    }
    await holdMedia(page);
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
    await settle(page, 300);
    await holdMedia(page);
    const png = await page.screenshot({ animations: "disabled", caret: "hide" });
    frames.push({ y, png, text: await page.evaluate(() => document.body.innerText) });
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  return frames;
}
