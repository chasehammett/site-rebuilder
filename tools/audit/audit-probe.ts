// Facts the audit reads inside the page. Serialised into the browser by
// page.evaluate, so each function is self-contained (no imports in scope).

import type { PageFacts } from "./types.ts";

/** Facts that need no network data. Resources, headers and errors are added by the runner. */
export type ProbedFacts = Omit<PageFacts, "url" | "viewport" | "status" | "headers" | "resources" | "consoleErrors" | "timing">;

export function probeFacts(): ProbedFacts {
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    return typeof el.checkVisibility === "function" ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  };
  const clean = (s: string | null | undefined, n = 80): string => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const meta = (sel: string): string => document.querySelector<HTMLMetaElement>(sel)?.content ?? "";
  const byIds = (ids: string | null): string =>
    (ids ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
  const accessibleName = (el: Element): string =>
    clean(
      el.getAttribute("aria-label") ||
        byIds(el.getAttribute("aria-labelledby")) ||
        (el as HTMLElement).innerText ||
        el.getAttribute("title") ||
        el.querySelector("img[alt]")?.getAttribute("alt") ||
        el.querySelector("svg title")?.textContent ||
        (el as HTMLInputElement).value,
    );
  const describe = (el: Element): string => {
    const name = accessibleName(el);
    const id = el.id ? `#${el.id}` : el.classList[0] ? `.${el.classList[0]}` : "";
    return `<${el.tagName.toLowerCase()}${id}>${name ? ` "${name.slice(0, 40)}"` : ""}`;
  };

  // Images
  const images = [...document.images].map((img) => {
    const r = img.getBoundingClientRect();
    return {
      src: img.currentSrc || img.src,
      alt: img.getAttribute("alt"),
      decorative: ["presentation", "none"].includes(img.getAttribute("role") ?? "") || img.closest("[aria-hidden=true]") !== null,
      naturalW: img.naturalWidth,
      naturalH: img.naturalHeight,
      renderedW: Math.round(r.width),
      renderedH: Math.round(r.height),
      loading: img.getAttribute("loading") ?? "",
      aboveFold: r.top + window.scrollY < window.innerHeight,
    };
  });

  // Links and controls
  const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible).map((a) => ({
    href: a.href,
    rawHref: a.getAttribute("href") ?? "",
    name: accessibleName(a),
  }));
  // WCAG 2.5.8 exempts a control when an equivalent target does the same thing:
  // a checkbox or radio is also toggled by clicking its <label>.
  const hasLabelTarget = (el: Element): boolean => {
    const labels = (el as HTMLInputElement).labels;
    return Boolean(labels && [...labels].some((l) => { const r = l.getBoundingClientRect(); return r.width >= 24 && r.height >= 24; }));
  };
  const inText = (el: Element): boolean => {
    const cs = getComputedStyle(el);
    const parent = el.parentElement;
    if (!cs.display.startsWith("inline") || !parent) return false;
    const own = [...parent.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "").join("").trim();
    return own.length > 20;
  };
  const controls = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, [role=button]")]
    .filter(visible)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { label: describe(el), name: accessibleName(el), tag: el.tagName.toLowerCase(), w: Math.round(r.width), h: Math.round(r.height), inline: inText(el) || hasLabelTarget(el) };
    });
  const fields = [...document.querySelectorAll<HTMLInputElement>("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea")]
    .filter(visible)
    .map((el) => ({
      label: describe(el) + (el.placeholder ? ` placeholder="${el.placeholder}"` : ""),
      labelled: (el.labels?.length ?? 0) > 0 || Boolean(el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title")),
    }));

  // Text contrast samples: one per distinct style + background combination.
  const samples = new Map<string, ProbedFacts["textSamples"][number]>();
  const layersFor = (el: Element): string[] | null => {
    const layers: string[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== "none") return null;
      const bg = cs.backgroundColor;
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        layers.push(bg);
        const alpha = /rgba?\([^)]*,\s*([\d.]+)\)/.exec(bg);
        if (!alpha || Number(alpha[1]) >= 1 || bg.startsWith("rgb(")) break;
      }
    }
    return layers;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = clean(node.textContent, 60);
    const el = node.parentElement;
    if (text.length < 2 || !el || !visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue; // visually-hidden text
    const cs = getComputedStyle(el);
    const layers = layersFor(el);
    const key = `${cs.color}|${layers?.join(",") ?? "image"}|${cs.fontSize}|${cs.fontWeight}`;
    const seen = samples.get(key);
    if (seen) seen.count++;
    else samples.set(key, { text, color: cs.color, layers, fontSize: parseFloat(cs.fontSize), fontWeight: Number(cs.fontWeight) || 400, count: 1 });
  }

  // Headings in document order
  const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")]
    .filter(visible)
    .map((h) => ({ level: Number(h.tagName[1]), text: clean(h.textContent, 60) }));

  // Duplicate ids
  const counts = new Map<string, number>();
  for (const el of document.querySelectorAll("[id]")) counts.set(el.id, (counts.get(el.id) ?? 0) + 1);

  // Libraries with known version globals
  const w = window as unknown as {
    jQuery?: { fn?: { jquery?: string; tooltip?: { Constructor?: { VERSION?: string } } } };
    bootstrap?: { Tooltip?: { VERSION?: string } };
  };
  const libraries: { name: string; version: string }[] = [];
  if (w.jQuery?.fn?.jquery) libraries.push({ name: "jQuery", version: w.jQuery.fn.jquery });
  const bs = w.bootstrap?.Tooltip?.VERSION ?? w.jQuery?.fn?.tooltip?.Constructor?.VERSION;
  if (bs) libraries.push({ name: "Bootstrap", version: bs });

  // What a visitor can act on before scrolling.
  const firstScreen = [...document.querySelectorAll<HTMLElement>("a[href], button, [role=button], input[type=submit]")]
    .filter((el) => {
      if (!visible(el)) return false;
      const r = el.getBoundingClientRect();
      return r.top < window.innerHeight && r.bottom > 0;
    })
    .slice(0, 40)
    .map((el) => {
      const cs = getComputedStyle(el);
      const filled = cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent";
      const outlined = parseFloat(cs.borderTopWidth) > 0 && parseFloat(cs.borderLeftWidth) > 0 && cs.borderTopStyle !== "none";
      const padded = parseFloat(cs.paddingLeft) >= 8 && parseFloat(cs.paddingTop) >= 4;
      return { name: accessibleName(el).slice(0, 60), href: el.getAttribute("href") ?? "", buttonLike: el.tagName !== "A" || ((filled || outlined) && padded) };
    });

  // JSON-LD: types, and whether anything carries an address or phone (LocalBusiness, Organization...).
  const types = new Set<string>();
  let hasAddress = false;
  let hasPhone = false;
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    for (const t of [o["@type"]].flat()) if (typeof t === "string") types.add(t);
    if (o.address) hasAddress = true;
    if (o.telephone) hasPhone = true;
    Object.values(o).forEach(walk);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.textContent ?? ""));
    } catch {
      /* invalid JSON-LD: search engines ignore it too */
    }
  }

  const head = document.head;
  return {
    meta: {
      title: document.title,
      description: meta('meta[name="description"]'),
      canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? "",
      robots: meta('meta[name="robots"]'),
      lang: document.documentElement.lang,
      viewport: meta('meta[name="viewport"]'),
      ogTitle: meta('meta[property="og:title"]'),
      ogImage: meta('meta[property="og:image"]'),
      hasFavicon: document.querySelector('link[rel~="icon"]') !== null,
    },
    headings,
    images,
    links,
    controls,
    fields,
    textSamples: [...samples.values()].slice(0, 300),
    overflowX: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    bodyText: document.body.innerText.slice(0, 60000),
    duplicateIds: [...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id),
    libraries,
    renderBlockingScripts: [...head.querySelectorAll<HTMLScriptElement>("script[src]")]
      // noModule scripts are legacy polyfills modern browsers never download.
      .filter((s) => !s.async && !s.defer && s.type !== "module" && !s.noModule)
      .map((s) => s.src),
    forms: [...document.forms].map((f) => ({ action: f.action, method: f.method })),
    firstScreen,
    structuredData: { types: [...types], hasAddress, hasPhone },
  };
}

/** Web vitals from the buffered performance timeline. Call after load, before scrolling. */
export async function probeTiming(): Promise<PageFacts["timing"]> {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const buffered = (type: string): Promise<PerformanceEntry[]> =>
    new Promise((resolve) => {
      const entries: PerformanceEntry[] = [];
      try {
        new PerformanceObserver((list) => entries.push(...list.getEntries())).observe({ type, buffered: true });
      } catch {
        resolve(entries);
      }
      setTimeout(() => resolve(entries), 250);
    });
  const lcp = await buffered("largest-contentful-paint");
  const shifts = (await buffered("layout-shift")) as (PerformanceEntry & { value: number; hadRecentInput: boolean })[];
  return {
    ttfb: nav ? Math.round(nav.responseStart - nav.startTime) : 0,
    domContentLoaded: nav ? Math.round(nav.domContentLoadedEventEnd - nav.startTime) : 0,
    load: nav ? Math.round(nav.loadEventEnd - nav.startTime) : 0,
    lcp: lcp.length ? Math.round(lcp[lcp.length - 1].startTime) : 0,
    cls: Number(shifts.filter((s) => !s.hadRecentInput).reduce((n, s) => n + s.value, 0).toFixed(3)),
  };
}
