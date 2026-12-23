// A healthy page's facts. Tests override only the field they are about, so
// each test reads as "a good page, except ...".

import type { PageFacts, SiteFacts } from "../../audit/types.ts";

const WORDS = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");

export function goodPage(overrides: Partial<PageFacts> = {}): PageFacts {
  return {
    url: "https://shop.example.org/about/",
    viewport: "desktop",
    status: 200,
    headers: {
      "strict-transport-security": "max-age=63072000",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
    meta: {
      title: "About us | Example Shop on Maui",
      description: "Family-run hardware store in Harbor Point since 1998. Tools, garden supplies and friendly advice.",
      canonical: "https://shop.example.org/about/",
      robots: "",
      lang: "en",
      viewport: "width=device-width, initial-scale=1",
      ogTitle: "About us",
      ogImage: "https://shop.example.org/og.jpg",
      hasFavicon: true,
    },
    headings: [{ level: 1, text: "About us" }, { level: 2, text: "Our story" }, { level: 3, text: "1998" }],
    images: [{ src: "https://shop.example.org/team.webp", alt: "Our team", decorative: false, naturalW: 1200, naturalH: 800, renderedW: 600, renderedH: 400, loading: "", aboveFold: true, bytes: 80_000, format: "webp" }],
    links: [{ href: "https://shop.example.org/contact/", rawHref: "/contact/", name: "Contact" }],
    controls: [{ label: "<a> \"Contact\"", name: "Contact", tag: "a", w: 120, h: 44, inline: false }],
    fields: [{ label: "<input#email>", labelled: true }],
    textSamples: [{ text: "Our story", color: "rgb(20, 20, 20)", layers: ["rgb(255, 255, 255)"], fontSize: 16, fontWeight: 400, count: 4 }],
    overflowX: 0,
    bodyText: `About us\nOur story ${WORDS}\n© 2026 Example Shop`,
    duplicateIds: [],
    libraries: [],
    timing: { ttfb: 120, domContentLoaded: 400, load: 700, lcp: 900, cls: 0.01 },
    renderBlockingScripts: [],
    forms: [{ action: "https://shop.example.org/api/contact", method: "post" }],
    firstScreen: [{ name: "Contact", href: "/contact/", buttonLike: false }, { name: "Visit the store", href: "#visit", buttonLike: true }],
    structuredData: { types: ["HardwareStore"], hasAddress: true, hasPhone: true },
    resources: [{ url: "https://shop.example.org/team.webp", type: "image", bytes: 80_000, status: 200 }],
    consoleErrors: [],
    ...overrides,
  };
}

export function withMeta(meta: Partial<PageFacts["meta"]>, rest: Partial<PageFacts> = {}): PageFacts {
  const base = goodPage();
  return { ...base, ...rest, meta: { ...base.meta, ...meta } };
}

export function goodSite(overrides: Partial<SiteFacts> = {}): SiteFacts {
  return {
    origin: "https://shop.example.org",
    robotsTxt: { found: true, sitemaps: ["https://shop.example.org/sitemap.xml"], disallowAll: false },
    sitemapFound: true,
    httpRedirectsToHttps: true,
    links: [{ url: "https://shop.example.org/contact/", status: 200, fromPages: ["/about/"] }],
    pages: [
      { url: "https://shop.example.org/", title: "Home", description: "Home page" },
      { url: "https://shop.example.org/about/", title: "About", description: "About page" },
    ],
    ...overrides,
  };
}
