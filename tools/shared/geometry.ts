// Plain geometry types and helpers shared across commands.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NamedBox extends Box {
  name: string;
}

/** Names of boxes that overlap the vertical span [y0, y1). */
export function namesAt(y0: number, y1: number, boxes: NamedBox[]): string[] {
  return boxes.filter((s) => s.y < y1 && s.y + s.h > y0).map((s) => s.name);
}

/** Scroll positions one viewport apart, ending exactly at the bottom, at most maxFrames of them. */
export function scrollStops(scrollHeight: number, viewportHeight: number, maxFrames: number, maxHeight: number): number[] {
  const last = Math.max(0, Math.min(scrollHeight, maxHeight) - viewportHeight);
  const stops: number[] = [];
  if (Math.ceil(last / viewportHeight) + 1 <= maxFrames) {
    for (let y = 0; y < last; y += viewportHeight) stops.push(y);
  } else {
    // More screens than frames: spread the frames evenly so the whole page is still seen.
    for (let i = 0; i < maxFrames - 1; i++) stops.push(Math.round((last * i) / (maxFrames - 1)));
  }
  stops.push(last);
  return [...new Set(stops)];
}

/**
 * A section's screenshot rectangle, clamped to the page and to `maxHeight`, or
 * null if nothing of it is on the page (a box can extend past the page edges,
 * and Playwright refuses a clip outside the image).
 */
export function clampClip(box: { x: number; y: number; w: number; h: number }, pageWidth: number, pageHeight: number, maxHeight: number): { x: number; y: number; width: number; height: number } | null {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const right = Math.min(pageWidth, box.x + box.w);
  const bottom = Math.min(pageHeight, box.y + box.h, y + maxHeight);
  return right - x >= 1 && bottom - y >= 1 ? { x, y, width: right - x, height: bottom - y } : null;
}
