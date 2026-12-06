// Pure rules for responsive images (Hugo's image processing, done our way):
// which widths to generate, the `sizes` attribute, and loading hints, all
// from widths measured in the built page rather than guessed.

/** One image as laid out at one viewport. */
export interface Placement {
  viewportWidth: number;
  viewportHeight: number;
  renderedWidth: number; // CSS px
  top: number; // document y of the image's top edge
}

export interface ImagePlan {
  widths: number[]; // variant widths to generate, ascending
  sizes: string;
  lazy: boolean; // below the first screen at every viewport
}

/**
 * Widths worth generating from the pixel widths visitors need, never above
 * the natural width, dropping widths within `minStep` (15%) of a kept one.
 */
export function variantWidths(targets: number[], natural: number, minStep = 0.15): number[] {
  const capped = [...new Set(targets.filter((w) => w > 0).map((w) => Math.min(Math.round(w), natural)))].filter((w) => w >= 16).sort((a, b) => a - b);
  const out: number[] = [];
  for (const w of capped) {
    if (!out.length || w > out[out.length - 1] * (1 + minStep)) out.push(w);
    else out[out.length - 1] = w; // keep the larger of two near-duplicates
  }
  return out;
}

/** Screen densities to cover: phones and tablets are mostly 2x or 3x, desktops 1x or 2x. */
export const densitiesFor = (viewportWidth: number, breakpoint = 800): number[] => (viewportWidth <= breakpoint ? [1, 2, 3] : [1, 2]);

/** Share of the viewport the image takes on small screens, as written into `sizes`. */
function smallVw(placements: Placement[], breakpoint: number): number | null {
  const small = placements.filter((p) => p.viewportWidth <= breakpoint && p.renderedWidth > 0);
  return small.length ? Math.min(100, Math.ceil(Math.max(...small.map((p) => (p.renderedWidth / p.viewportWidth) * 100)))) : null;
}

/** The `sizes` attribute from measured placements: a vw share on small screens, px on large ones. */
export function sizesAttr(placements: Placement[], breakpoint = 800): string {
  const large = placements.filter((p) => p.viewportWidth > breakpoint && p.renderedWidth > 0);
  const vw = smallVw(placements, breakpoint);
  const px = large.length ? Math.ceil(Math.max(...large.map((p) => p.renderedWidth))) : null;
  if (vw !== null && px !== null) return `(max-width: ${breakpoint}px) ${vw}vw, ${px}px`;
  if (vw !== null) return `${vw}vw`;
  return px !== null ? `${px}px` : "100vw";
}

/**
 * Pixel widths visitors will ask for. They come from the `sizes` value the
 * browser reads (not the raw measurement), so a rounded-up 92vw on a 3x
 * phone still finds a file that is wide enough.
 */
export function targetWidths(placements: Placement[], breakpoint = 800): number[] {
  const vw = smallVw(placements, breakpoint);
  return placements.filter((p) => p.renderedWidth > 0).flatMap((p) => {
    const slot = p.viewportWidth <= breakpoint && vw !== null ? (vw / 100) * p.viewportWidth : Math.ceil(p.renderedWidth);
    return densitiesFor(p.viewportWidth, breakpoint).map((d) => Math.ceil(slot * d));
  });
}

export function planImage(placements: Placement[], natural: number): ImagePlan {
  return {
    widths: variantWidths(targetWidths(placements), natural),
    sizes: sizesAttr(placements),
    lazy: placements.length > 0 && placements.every((p) => p.top >= p.viewportHeight),
  };
}

/**
 * Variant file name with a content hash, so the file can be cached forever
 * and two different hero.png files never collide: hero.png -> hero.3f2a1c9b-960.webp
 */
export function variantName(file: string, hash: string, width: number): string {
  const base = (file.split("/").pop() ?? file).replace(/\.[a-z0-9]+$/i, "");
  return `${base}.${hash.slice(0, 8)}-${width}.webp`;
}

/** Files worth resizing: raster formats only. SVG is already resolution-free and GIFs may be animated. */
export const RESIZABLE = /\.(png|jpe?g|webp|avif)$/i;
