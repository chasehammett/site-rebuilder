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
