// Pinned scroll scenes: a sticky "stage" inside a tall track whose content
// changes as you scroll. Full-page screenshots flatten these, so we scroll
// through each track in small steps and record:
//   - the timeline: which heading is on stage at each scroll progress
//   - the canvas output at each step, saved as a numbered image sequence the
//     rebuild can scrub (works for canvas, WebGL, packed frame files, anything
//     that ends up drawn on a <canvas>)
//   - scroll-scrubbed <video> time at each step

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Viewport } from "../shared/browser.ts";
import { type BlobInfo, pickVideoTrack, streamExtension } from "./blob-media.ts";
import { compressTimeline, sampleCount, simplifyCurve, type TimelineSample, type TimelineSegment } from "./scene-timeline.ts";

export interface PinnedTrack {
  index: number;
  name: string;
  trackTop: number; // document y where the track starts
  trackHeight: number;
  stickyTop: number; // CSS top of the sticky stage, px
  stickyHeight: number;
}

export interface SceneCapture {
  viewport: string;
  track: PinnedTrack;
  scrollStart: number; // window.scrollY where pinning starts
  scrollEnd: number; // window.scrollY where the stage releases
  timeline: TimelineSegment[];
  /** Opacity over progress for each scene heading, simplified; for sources that crossfade with scroll. */
  curves: { label: string; curve: [number, number][] }[];
  sequence: { dir: string; publicPath: string; frames: number; width: number; height: number; format: string } | null;
  /** src is the file URL, or a public path when the video was rebuilt from recorded stream segments. */
  video: { src: string; times: number[]; blob?: BlobInfo | null; fromStream?: boolean } | null;
}


/** In-page: find sticky stages whose track is taller than the viewport. Self-contained. */
function findTracks(): PinnedTrack[] {
  const tracks: PinnedTrack[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const cs = getComputedStyle(el);
    if (cs.position !== "sticky" || !el.parentElement) continue;
    const parent = el.parentElement.getBoundingClientRect();
    const own = el.getBoundingClientRect();
    if (parent.height < window.innerHeight * 1.3 || own.height < window.innerHeight * 0.4) continue;
    const index = tracks.length;
    el.setAttribute("data-cloner-pin", String(index));
    tracks.push({
      index,
      name: el.getAttribute("aria-label") || el.id || (el.className && typeof el.className === "string" ? `.${el.className.split(" ")[0]}` : el.tagName.toLowerCase()),
      trackTop: Math.round(parent.top + window.scrollY),
      trackHeight: Math.round(parent.height),
      stickyTop: parseFloat(cs.top) || 0,
      stickyHeight: Math.round(own.height),
    });
  }
  return tracks;
}

interface StepReading {
  label: string;
  opacities: { label: string; opacity: number }[]; // every heading on the stage, visible or not
  canvas: string | null; // data URL
  canvasSize: { w: number; h: number } | null;
  videoTime: number | null;
  videoSrc: string | null;
}

/** In-page: what the stage shows right now. Self-contained. */
async function readStage([index, quality]: [number, number]): Promise<StepReading> {
  const stage = document.querySelector(`[data-cloner-pin="${index}"]`);
  if (!stage) return { label: "", opacities: [], canvas: null, canvasSize: null, videoTime: null, videoSrc: null };
  const shown = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) return false;
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.5) return false;
    }
    return true;
  };
  // Effective opacity of each heading: the product of opacities up to the stage.
  const opacities = [...stage.querySelectorAll("h1,h2,h3")].map((h) => {
    let o = 1;
    for (let n: Element | null = h; n && n !== stage.parentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden") { o = 0; break; }
      o *= Number(cs.opacity);
    }
    return { label: ((h as HTMLElement).innerText || h.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60), opacity: Math.round(o * 100) / 100 };
  });
  const headings = [...stage.querySelectorAll("h1,h2,h3")].filter(shown);
  const biggest = headings.sort((a, b) => parseFloat(getComputedStyle(b).fontSize) - parseFloat(getComputedStyle(a).fontSize))[0];
  const label = ((biggest as HTMLElement | undefined)?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const canvases = [...stage.querySelectorAll("canvas")].filter(shown);
  const canvas = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  let data: string | null = null;
  if (canvas) {
    try {
      data = canvas.toDataURL("image/webp", quality);
      if (data.length < 1500) data = null; // blank (e.g. WebGL without preserveDrawingBuffer)
    } catch {
      data = null; // tainted by cross-origin images
    }
  }
  const video = [...stage.querySelectorAll("video")].filter(shown)[0];
  return {
    label,
    opacities,
    canvas: data,
    canvasSize: canvas ? { w: canvas.width, h: canvas.height } : null,
    videoTime: video ? Math.round(video.currentTime * 1000) / 1000 : null,
    videoSrc: video ? video.currentSrc : null,
  };
}

export interface SceneOptions {
  publicDir: string;
  publicUrl: string;
  pageSlug: string;
  quality: number; // WebP quality for recorded frames, 0-1
}

export async function captureScenes(page: Page, vp: Viewport, out: SceneOptions): Promise<SceneCapture[]> {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const tracks = await page.evaluate(findTracks);
  const scenes: SceneCapture[] = [];
  for (const track of tracks) {
    const scrollStart = Math.max(0, track.trackTop - track.stickyTop);
    const scrollEnd = Math.max(scrollStart + 1, track.trackTop + track.trackHeight - track.stickyHeight - track.stickyTop);
    const n = sampleCount(scrollEnd - scrollStart, vp.height);
    const samples: TimelineSample[] = [];
    const frames: Buffer[] = [];
    let size: { w: number; h: number } | null = null;
    let fallbackToScreenshot = false;
    const videoTimes: number[] = [];
    const opacityPoints = new Map<string, [number, number][]>();
    let videoSrc: string | null = null;

    for (let i = 0; i < n; i++) {
      const progress = i / (n - 1);
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), Math.round(scrollStart + progress * (scrollEnd - scrollStart)));
      await page.waitForTimeout(160);
      const r = await page.evaluate(readStage, [track.index, out.quality] as [number, number]);
      samples.push({ progress, label: r.label });
      for (const o of r.opacities) {
        if (!o.label) continue;
        if (!opacityPoints.has(o.label)) opacityPoints.set(o.label, []);
        opacityPoints.get(o.label)!.push([progress, o.opacity]);
      }
      if (r.videoTime !== null) { videoTimes.push(r.videoTime); videoSrc = r.videoSrc; }
      if (r.canvasSize) size = r.canvasSize;
      if (r.canvas && !fallbackToScreenshot) {
        frames.push(Buffer.from(r.canvas.slice(r.canvas.indexOf(",") + 1), "base64"));
      } else if (r.canvasSize) {
        // Canvas cannot be read directly: screenshot the element instead.
        fallbackToScreenshot = true;
        frames.push(await page.locator(`[data-cloner-pin="${track.index}"] canvas`).first().screenshot({ type: "png", omitBackground: true }));
      }
    }

    let sequence: SceneCapture["sequence"] = null;
    if (frames.length) {
      const name = `${out.pageSlug}-${vp.name}-scene${track.index + 1}`;
      const dir = join(out.publicDir, "sequences", name);
      const format = fallbackToScreenshot ? "png" : "webp";
      await mkdir(dir, { recursive: true });
      for (const [i, f] of frames.entries()) await writeFile(join(dir, `frame-${String(i + 1).padStart(3, "0")}.${format}`), f);
      sequence = { dir, publicPath: `${out.publicUrl}/sequences/${name}`, frames: frames.length, width: size?.w ?? 0, height: size?.h ?? 0, format };
    }
    scenes.push({
      viewport: vp.name, track, scrollStart, scrollEnd, timeline: compressTimeline(samples), sequence,
      curves: [...opacityPoints.entries()]
        .filter(([, pts]) => pts.some(([, o]) => o > 0.05))
        .map(([label, pts]) => ({ label, curve: simplifyCurve(pts) })),
      video: videoSrc ? await sceneVideo(page, videoSrc, videoTimes, `${out.pageSlug}-${vp.name}-scene${track.index + 1}`, out) : null,
    });
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  return scenes;
}


/**
 * The scrubbed video of a scene. A blob: video made from a downloaded file keeps
 * its blob info so capture-site can trace the file. A streamed (MediaSource)
 * video is saved from the segments the page appended: init segment plus media
 * segments in order make one playable file.
 */
async function sceneVideo(page: Page, src: string, times: number[], name: string, out: SceneOptions): Promise<SceneCapture["video"]> {
  if (!src.startsWith("blob:")) return { src, times };
  const blob = await page.evaluate((u) => (window as unknown as { __clonerBlobs?: Record<string, BlobInfo> }).__clonerBlobs?.[u] ?? null, src);
  if (!blob?.mediaSource) return { src, times, blob };
  const tracks = await page.evaluate((u) => ((window as unknown as { __clonerStreams?: Record<string, { mime: string; bytes: number }[]> }).__clonerStreams?.[u] ?? []).map((t, i) => ({ i, mime: t.mime, bytes: t.bytes })), src);
  const track = pickVideoTrack(tracks);
  if (!track) return { src, times, blob };
  const base64 = await page.evaluate(([u, i]) => {
    const t = (window as unknown as { __clonerStreams: Record<string, { chunks: Uint8Array[] }[]> }).__clonerStreams[u][i];
    let s = "";
    for (const c of t.chunks) for (let k = 0; k < c.length; k += 0x8000) s += String.fromCharCode(...c.subarray(k, k + 0x8000));
    return btoa(s);
  }, [src, track.i] as [string, number]);
  const file = `${name}.${streamExtension(track.mime)}`;
  await mkdir(join(out.publicDir, "videos"), { recursive: true });
  await writeFile(join(out.publicDir, "videos", file), Buffer.from(base64, "base64"));
  return { src: `${out.publicUrl}/videos/${file}`, times, blob, fromStream: true };
}
