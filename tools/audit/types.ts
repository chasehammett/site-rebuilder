// Shapes shared by the audit: the raw facts gathered from a page, and the
// issues the checks produce from them.

export type Severity = "high" | "medium" | "low";
export type Category = "SEO" | "Accessibility" | "Performance" | "Reliability" | "Security" | "Content" | "Conversion";

/**
 * Where the fix belongs:
 * - rebuild: fix it in the copied site (most issues)
 * - hosting: server, DNS or deploy settings (headers, redirects)
 * - owner:   needs a decision or content from the site owner
 */
export type FixWhere = "rebuild" | "hosting" | "owner";

export interface Issue {
  id: string; // stable check id, e.g. "a11y/img-alt"
  category: Category;
  severity: Severity;
  title: string; // one line: what is wrong
  detail: string; // why it matters
  fix: string; // what to do
  fixWhere: FixWhere;
  where: string[]; // examples: page + element, capped
  count: number; // total occurrences
  magnitude?: number; // size of the problem (bytes, ms, px...) so merged issues keep the worst title
}

export interface ImageFact {
  src: string;
  alt: string | null; // null = attribute missing
  decorative: boolean; // role=presentation/none or aria-hidden
  naturalW: number;
  naturalH: number;
  renderedW: number;
  renderedH: number;
  loading: string;
  aboveFold: boolean;
  bytes?: number;
  format?: string;
}

export interface LinkFact {
  href: string; // resolved
  rawHref: string;
  name: string; // accessible name
}

export interface ControlFact {
  label: string; // short description for reports
  name: string; // accessible name
  tag: string;
  w: number;
  h: number;
  inline: boolean; // exempt from target size: a link inside running text, or a control whose <label> is a large enough target
}

export interface FieldFact {
  label: string;
  labelled: boolean;
}

export interface TextSample {
  text: string;
  color: string;
  /** Background colors from the element outward until an opaque one; null when a background image is behind the text. */
  layers: string[] | null;
  fontSize: number;
  fontWeight: number;
  count: number;
}

export interface ResourceFact {
  url: string;
  type: string; // Playwright resource type
  bytes: number;
  status: number;
}

export interface PageFacts {
  url: string;
  viewport: string; // "desktop" | "mobile"
  status: number;
  headers: Record<string, string>;
  meta: {
    title: string;
    description: string;
    canonical: string;
    robots: string;
    lang: string;
    viewport: string;
    ogTitle: string;
    ogImage: string;
    hasFavicon: boolean;
  };
  headings: { level: number; text: string }[];
  images: ImageFact[];
  links: LinkFact[];
  controls: ControlFact[];
  fields: FieldFact[];
  textSamples: TextSample[];
  overflowX: number;
  bodyText: string;
  duplicateIds: string[];
  libraries: { name: string; version: string }[];
  timing: { ttfb: number; domContentLoaded: number; load: number; lcp: number; cls: number };
  renderBlockingScripts: string[];
  forms: { action: string; method: string }[];
  /** Links and buttons visible without scrolling. buttonLike: styled as a button (filled or outlined), not a plain text link. */
  firstScreen: { name: string; href: string; buttonLike: boolean }[];
  /** What the page's JSON-LD says: schema.org types, and whether any item gives an address or phone. */
  structuredData: { types: string[]; hasAddress: boolean; hasPhone: boolean };
  resources: ResourceFact[];
  consoleErrors: string[];
}

export interface SiteFacts {
  origin: string;
  robotsTxt: { found: boolean; sitemaps: string[]; disallowAll: boolean };
  sitemapFound: boolean;
  httpRedirectsToHttps: boolean | null; // null when the site is not served over https
  links: { url: string; status: number; error?: string; fromPages: string[] }[];
  pages: { url: string; title: string; description: string }[];
}

/** Build an issue, capping the example list. */
export function issue(base: Omit<Issue, "where" | "count">, where: string[]): Issue {
  return { ...base, where: where.slice(0, 8), count: where.length };
}
