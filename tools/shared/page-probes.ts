// Measurements taken inside the page. Capture and compare both use these, so
// the source and the rebuild are always measured the same way.
//
// Each exported function is serialised into the browser by page.evaluate, so
// it must be self-contained: no imports and no references to module scope.

import type { Box } from "./geometry.ts";

export interface SectionInfo {
  name: string;
  marker: string | null;
  tag: string;
  box: Box;
  position: string;
  background: string;
  backgroundImage: string | null;
  heading: string;
  text: string;
  links: { text: string; href: string }[];
  images: { src: string; alt: string; w: number; h: number }[];
  elements: ElementSpec[];
}

export interface ElementSpec {
  tag: string;
  text: string;
  box: Box;
  font: string;
  color: string;
  background: string;
  padding: string;
  radius: string;
  border: string;
}

/**
 * Top-level visual sections, in document order. If the page marks sections
 * with data-clone-section (the local rebuild does), those are used as-is.
 * Otherwise wrappers are descended until the page splits into stacked blocks.
 */
export function inPageSections(): SectionInfo[] {
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK", "META", "svg"]);
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const shown = typeof el.checkVisibility === "function" ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
    return shown && r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0;
  };
  const significant = (el: Element): boolean => {
    if (SKIP.has(el.tagName) || !visible(el)) return false;
    const r = el.getBoundingClientRect();
    return r.height >= 24 && r.width >= window.innerWidth * 0.5;
  };
  // display: contents wrappers have no box of their own (Framer wraps <main> in one): use their children.
  const boxed = (el: Element): Element[] => [...el.children].flatMap((c) => (getComputedStyle(c).display === "contents" ? boxed(c) : [c]));
  const kids = (el: Element): Element[] => boxed(el).filter(significant);
  const top = (el: Element): number => el.getBoundingClientRect().top + window.scrollY;
  const bottom = (el: Element): number => el.getBoundingClientRect().bottom + window.scrollY;

  let found: Element[] = [...document.querySelectorAll("[data-clone-section]")].filter(visible);
  // Fixed overlays (cookie bars, floating controls) are reported separately, not as sections.
  const notFixed = (el: Element): boolean => getComputedStyle(el).position !== "fixed";
  if (found.length === 0) {
    let list = kids(document.body);
    for (let depth = 0; depth < 12 && list.length === 1 && kids(list[0]).length >= 1; depth++) list = kids(list[0]);
    const out: Element[] = [];
    // Never split these: a footer is one section, not thirty footnotes.
    const ATOMIC = new Set(["HEADER", "FOOTER", "NAV", "UL", "OL", "DL", "TABLE", "FORM"]);
    const expand = (el: Element, depth: number, hops = 0): void => {
      if (ATOMIC.has(el.tagName) || el.getAttribute("role") === "contentinfo") {
        out.push(el);
        return;
      }
      const c = kids(el);
      // A wrapper whose only child fills it (frames, layout shells): look through it.
      if (c.length === 1 && hops < 8 && c[0].getBoundingClientRect().height >= el.getBoundingClientRect().height * 0.8) return expand(c[0], depth, hops + 1);
      // Stacked top to bottom. Small overlaps (negative margins, a footnote tucked under the
      // section above) still count; side-by-side columns and full-size background layers do not.
      const height = (e: Element): number => bottom(e) - top(e);
      const stacked = c.length >= 2 && c.every((x, i) => i === 0 || bottom(c[i - 1]) - top(x) <= Math.max(2, 0.5 * Math.min(height(x), height(c[i - 1]))));
      const tall = el.getBoundingClientRect().height > window.innerHeight * 1.5;
      if (depth < 3 && stacked && (el.tagName === "MAIN" || tall)) c.forEach((x) => expand(x, depth + 1, hops));
      else out.push(el);
    };
    list.forEach((x) => expand(x, 0));
    found = out.filter(notFixed);
  }
  found.sort((a, b) => top(a) - top(b));

  const clean = (s: string | null | undefined, n: number): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  return found.map((el, i) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const heading = clean(el.querySelector("h1,h2,h3,h4")?.textContent, 80);
    const label =
      el.getAttribute("data-clone-section") ||
      el.getAttribute("data-framer-name") ||
      el.getAttribute("aria-label") ||
      el.id ||
      heading ||
      `${el.tagName.toLowerCase()}${el.classList[0] ? "." + el.classList[0] : ""}`;
    const bgUrl = /url\(["']?([^"')]+)/.exec(cs.backgroundImage);
    return {
      name: `s${String(i + 1).padStart(2, "0")} ${clean(label, 40)}`,
      marker: el.getAttribute("data-clone-section"),
      tag: el.tagName.toLowerCase(),
      box: { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) },
      position: cs.position,
      background: cs.backgroundColor,
      backgroundImage: bgUrl ? new URL(bgUrl[1], location.href).href : null,
      heading,
      text: (el as HTMLElement).innerText ?? "",
      links: [...el.querySelectorAll("a[href]")]
        .filter(visible)
        .map((a) => ({ text: clean((a as HTMLElement).innerText || a.getAttribute("aria-label"), 80), href: (a as HTMLAnchorElement).href })),
      elements: [...el.querySelectorAll("h1,h2,h3,h4,h5,h6,p,a,button,img,video,svg,input,textarea,select,li")]
        .filter((x) => visible(x) && !(x.tagName === "LI" && x.querySelector("a,p")) && !(x.tagName === "svg" && x.closest("a,button")))
        .slice(0, 30)
        .map((x) => {
          const b = x.getBoundingClientRect();
          const c = getComputedStyle(x);
          const none = (v: string, empty: string): string => (v === empty ? "" : v);
          return {
            tag: x.tagName.toLowerCase(),
            text: clean((x as HTMLElement).innerText || x.getAttribute("alt") || x.getAttribute("aria-label"), 40),
            box: { x: Math.round(b.left + window.scrollX), y: Math.round(b.top + window.scrollY), w: Math.round(b.width), h: Math.round(b.height) },
            font: `${c.fontFamily.split(",")[0].replace(/["']/g, "")} ${c.fontSize}/${c.lineHeight} ${c.fontWeight}${c.letterSpacing !== "normal" ? " ls " + c.letterSpacing : ""}${c.textTransform !== "none" ? " " + c.textTransform : ""}`,
            color: c.color,
            background: none(c.backgroundColor, "rgba(0, 0, 0, 0)"),
            padding: none(c.padding, "0px"),
            radius: none(c.borderRadius, "0px"),
            border: c.borderStyle === "none" || c.borderWidth === "0px" ? "" : `${c.borderWidth} ${c.borderStyle} ${c.borderColor}`,
          };
        }),
      images: [...el.querySelectorAll("img")]
        .filter(visible)
        .map((img) => {
          const b = img.getBoundingClientRect();
          return { src: img.currentSrc || img.src, alt: img.alt, w: Math.round(b.width), h: Math.round(b.height) };
        }),
    };
  });
}

export interface DesignInfo {
  meta: { title: string; lang: string; description: string; ogImage: string; canonical: string; themeColor: string; icons: string[] };
  docSize: { width: number; height: number };
  typography: { family: string; size: string; weight: string; lineHeight: string; letterSpacing: string; transform: string; chars: number; sample: string; tags: string[] }[];
  textColors: { value: string; chars: number }[];
  backgrounds: { value: string; area: number }[];
  containers: { width: number; count: number }[];
  loadedFonts: { family: string; weight: string; style: string }[];
  inlineCss: string[];
  fixed: { name: string; position: string; box: Box }[];
  interactive: { kind: string; label: string }[];
  forms: { action: string; method: string; fields: string[] }[];
  videos: { src: string; poster: string; autoplay: boolean; loop: boolean; muted: boolean }[];
  backgroundImages: string[];
  motion: { libraries: string[]; runningAnimations: number };
}

export function inPageDesign(): DesignInfo {
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0;
  };
  const clean = (s: string | null | undefined, n: number): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const metaContent = (sel: string): string => document.querySelector<HTMLMetaElement>(sel)?.content ?? "";
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) };
  };

  const typo = new Map<string, DesignInfo["typography"][number]>();
  const colors = new Map<string, number>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = clean(n.textContent, 400);
    const el = n.parentElement;
    if (!text || !el || !visible(el)) continue;
    const cs = getComputedStyle(el);
    const key = [cs.fontFamily, cs.fontSize, cs.fontWeight, cs.lineHeight, cs.letterSpacing, cs.textTransform].join("|");
    const entry = typo.get(key) ?? {
      family: cs.fontFamily, size: cs.fontSize, weight: cs.fontWeight, lineHeight: cs.lineHeight,
      letterSpacing: cs.letterSpacing, transform: cs.textTransform, chars: 0, sample: text.slice(0, 60), tags: [],
    };
    entry.chars += text.length;
    const tag = el.tagName.toLowerCase();
    if (!entry.tags.includes(tag) && entry.tags.length < 5) entry.tags.push(tag);
    typo.set(key, entry);
    colors.set(cs.color, (colors.get(cs.color) ?? 0) + text.length);
  }

  const backgrounds = new Map<string, number>();
  const widths = new Map<number, number>();
  const fixed: DesignInfo["fixed"] = [];
  const bgImages = new Set<string>();
  const vw = window.innerWidth;
  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") {
      backgrounds.set(cs.backgroundColor, (backgrounds.get(cs.backgroundColor) ?? 0) + Math.round(r.width * r.height));
    }
    for (const m of cs.backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)) bgImages.add(new URL(m[1], location.href).href);
    const centered = Math.abs(r.left - (vw - r.right)) <= 2 && r.width < vw - 8 && r.width >= 280 && r.height >= 60;
    if (centered) widths.set(Math.round(r.width), (widths.get(Math.round(r.width)) ?? 0) + 1);
    if ((cs.position === "fixed" || cs.position === "sticky") && r.height > 0) {
      fixed.push({ name: `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : el.classList[0] ? "." + el.classList[0] : ""}`, position: cs.position, box: boxOf(el) });
    }
  }

  const interactive: DesignInfo["interactive"] = [];
  const add = (kind: string, sel: string): void => {
    for (const el of document.querySelectorAll(sel)) {
      if (interactive.length >= 60) return;
      interactive.push({ kind, label: clean((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.getAttribute("aria-controls"), 60) });
    }
  };
  add("toggle (aria-expanded)", "[aria-expanded]");
  add("details/summary", "details > summary");
  add("tab", "[role=tab]");
  add("dialog", "dialog, [role=dialog]");
  add("carousel", ".swiper, .splide, .slick-slider, .embla, .glide, [aria-roledescription=carousel]");

  const w = window as unknown as Record<string, unknown>;
  const libraries: string[] = [];
  if (w.lenis || document.documentElement.classList.contains("lenis")) libraries.push("Lenis smooth scroll");
  if (w.gsap) libraries.push("GSAP");
  if (w.ScrollTrigger) libraries.push("GSAP ScrollTrigger");
  if (document.querySelector("[data-framer-name], [data-framer-component-type]")) libraries.push("Framer");
  if (document.querySelector("[data-aos]")) libraries.push("AOS");
  if (w.Swiper || document.querySelector(".swiper")) libraries.push("Swiper");
  if (w.Webflow || document.documentElement.hasAttribute("data-wf-page")) libraries.push("Webflow interactions");
  if (document.querySelector("[data-scroll-container], [data-scroll]")) libraries.push("Locomotive Scroll");

  const sortDesc = <T,>(m: Map<T, number>): [T, number][] => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return {
    meta: {
      title: document.title,
      lang: document.documentElement.lang,
      description: metaContent('meta[name="description"]'),
      ogImage: metaContent('meta[property="og:image"]'),
      canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? "",
      themeColor: metaContent('meta[name="theme-color"]'),
      icons: [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')].map((l) => l.href),
    },
    docSize: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
    typography: [...typo.values()].sort((a, b) => b.chars - a.chars).slice(0, 16),
    textColors: sortDesc(colors).slice(0, 12).map(([value, chars]) => ({ value, chars })),
    backgrounds: sortDesc(backgrounds).slice(0, 12).map(([value, area]) => ({ value, area })),
    containers: sortDesc(widths).slice(0, 6).map(([width, count]) => ({ width, count })),
    loadedFonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => ({ family: f.family.replace(/["']/g, ""), weight: f.weight, style: f.style })),
    inlineCss: [...document.querySelectorAll("style")].map((s) => s.textContent ?? "").filter(Boolean),
    fixed: fixed.slice(0, 10),
    interactive,
    forms: [...document.querySelectorAll("form")].map((f) => ({
      action: f.action,
      method: f.method,
      fields: [...f.querySelectorAll("input, select, textarea")]
        .filter((x) => (x as HTMLInputElement).type !== "hidden")
        .map((x) => `${x.tagName.toLowerCase()}[${(x as HTMLInputElement).type || ""}] ${x.getAttribute("name") ?? ""}`.trim()),
    })),
    videos: [...document.querySelectorAll("video")].map((v) => ({
      src: v.currentSrc || v.querySelector("source")?.src || v.src,
      poster: v.poster,
      autoplay: v.autoplay,
      loop: v.loop,
      muted: v.muted,
    })),
    backgroundImages: [...bgImages],
    motion: { libraries, runningAnimations: document.getAnimations().length },
  };
}

export interface Health {
  overflowX: number;
  brokenImages: string[];
}

export function inPageHealth(): Health {
  return {
    overflowX: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    brokenImages: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute("src")).map((i) => i.currentSrc || i.src),
  };
}

// ---------------------------------------------------------------------------
// Popups. Cookie banners, newsletter and discount popups and similar overlays
// cover the page and often lock its scrolling, so the tools would measure the
// popup instead of the site. Both functions run in the page and are
// self-contained. Cookie banners get the privacy-preserving answer (decline or
// reject), never accept.

/** Step 1: click the close, "no thanks" or decline control of each popup. Returns what was closed. */
export function inPageClosePopups(): string[] {
  const KEY = /cookie|consent|gdpr|onetrust|didomi|cmp|privacy|modal|popup|pop-up|newsletter|klaviyo|privy|attentive|justuno|optin|opt-in|subscribe|signup|sign-up|interstitial|overlay|lightbox|dialog|backdrop/i;
  const CLOSE = /^(close|dismiss|no,? thanks|no thank you|not now|maybe later|decline( all)?|reject( all)?( cookies)?|deny|refuse|necessary only|only necessary|essential only|use necessary cookies only|continue without accepting|×|✕|✖|x)$/i;
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
  };
  const popupOf = (el: Element): Element | null => {
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      if (e.matches('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]')) return e;
      const cs = getComputedStyle(e);
      if ((cs.position === "fixed" || cs.position === "sticky") && KEY.test(`${e.id} ${e.getAttribute("class") ?? ""} ${e.getAttribute("aria-label") ?? ""}`)) return e;
    }
    return null;
  };
  const closed: string[] = [];
  const done = new Set<Element>();
  for (const b of document.querySelectorAll('button, [role="button"], a, [aria-label]')) {
    if (!visible(b)) continue;
    const aria = b.getAttribute("aria-label") ?? "";
    const label = (aria || b.textContent || "").replace(/\s+/g, " ").trim();
    if (!CLOSE.test(label) && !/^close\b/i.test(aria)) continue;
    const popup = popupOf(b);
    if (!popup || done.has(popup)) continue;
    done.add(popup);
    (b as HTMLElement).click();
    closed.push(`${label} (${(popup.getAttribute("aria-label") || popup.id || String(popup.getAttribute("class") ?? popup.tagName)).slice(0, 50)})`);
  }
  return closed;
}

/**
 * Step 2, after the close buttons had time to work: hide popups that are still
 * showing (only ones marked as dialogs or named like popups, never just any
 * full-screen element: some sites are one fixed canvas), and if anything was
 * dealt with, unlock scrolling the popup locked. Returns what was hidden.
 */
export function inPageHidePopups(anyClosed: boolean): string[] {
  const KEY = /cookie|consent|gdpr|onetrust|didomi|modal|popup|pop-up|newsletter|klaviyo|privy|attentive|justuno|optin|opt-in|signup|sign-up|interstitial|overlay|lightbox|backdrop/i;
  const hidden: string[] = [];
  for (const el of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(el);
    if (cs.position !== "fixed" || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.05) continue;
    const r = el.getBoundingClientRect();
    if (r.width * r.height < innerWidth * innerHeight * 0.15) continue;
    const named = KEY.test(`${el.id} ${el.getAttribute("class") ?? ""} ${el.getAttribute("aria-label") ?? ""}`);
    const dialog = el.matches('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]');
    if (!named && !dialog) continue;
    if (el.querySelector("main, [role=main]") || el.contains(document.querySelector("h1"))) continue; // the page itself, not a popup over it
    (el as HTMLElement).style.setProperty("display", "none", "important");
    hidden.push((el.getAttribute("aria-label") || el.id || String(el.getAttribute("class") ?? el.tagName)).slice(0, 50));
  }
  if (anyClosed || hidden.length) {
    for (const el of [document.documentElement, document.body]) {
      if (/hidden|clip/.test(getComputedStyle(el).overflowY)) el.style.setProperty("overflow", "visible", "important");
    }
  }
  return hidden;
}
