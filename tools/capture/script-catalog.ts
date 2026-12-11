// Classify the scripts and runtime data a site loads, and say what the
// rebuild should do with each. Pure: works on URLs and a little content.

import { fitPath } from "../shared/naming.ts";

export type ScriptRole =
  | "analytics"
  | "tag-manager"
  | "chat"
  | "payments"
  | "booking-forms"
  | "embed"
  | "fonts"
  | "framework-runtime"
  | "library"
  | "site-code"
  | "runtime-data";

export const ADVICE: Record<ScriptRole, string> = {
  "analytics": "Re-add with the owner's own account ID if they still use it; otherwise drop.",
  "tag-manager": "Re-add the owner's container only if they use it; it loads other tags you cannot see here.",
  "chat": "Keep: install the provider's official snippet with the owner's account.",
  "payments": "Keep: use the provider's official script or SDK with the owner's keys. Never copy keys from the source.",
  "booking-forms": "Keep: re-embed with the provider's official code and the owner's account.",
  "embed": "Keep the embed (map, video) using the provider's embed code.",
  "fonts": "Replace with the self-hosted font files capture already downloaded.",
  "framework-runtime": "Not needed: the rebuild brings its own framework.",
  "library": "Rebuild the behaviour, or add the same library at a current version if it is still worth it.",
  "site-code": "Read it for behaviour, then rebuild that behaviour. The mirror runs it unchanged.",
  "runtime-data": "Data the site's own code loads (JSON, frame packs, models). Copied for the mirror; the rebuild may not need it.",
};

const RULES: { role: ScriptRole; pattern: RegExp; name: string }[] = [
  { role: "tag-manager", pattern: /googletagmanager\.com\/gtm\.js/i, name: "Google Tag Manager" },
  { role: "analytics", pattern: /googletagmanager\.com\/gtag|google-analytics\.com/i, name: "Google Analytics" },
  { role: "analytics", pattern: /\/_vercel\/insights|vercel-scripts\.com|\/_vercel\/speed-insights/i, name: "Vercel Analytics" },
  { role: "analytics", pattern: /plausible\.io|umami|simpleanalytics|usefathom|cloudflareinsights/i, name: "Privacy analytics" },
  { role: "analytics", pattern: /connect\.facebook\.net|fbevents|snap\.licdn|analytics\.tiktok|bat\.bing/i, name: "Ad pixel" },
  { role: "analytics", pattern: /hotjar|clarity\.ms|fullstory|mixpanel|segment\.(com|io)|heap(analytics)?\.|posthog/i, name: "Product analytics" },
  { role: "analytics", pattern: /\/(analytics|gtag|tracking)(\.min)?\.m?js(\?|$)/i, name: "Analytics script" },
  { role: "chat", pattern: /intercom|crisp\.chat|tawk\.to|driftt?\.|zdassets|zendesk|livechat|hs-scripts|hubspot|tidio/i, name: "Chat widget" },
  { role: "payments", pattern: /js\.stripe\.com|paypal(objects)?\.com|squareup|square\.site|braintree/i, name: "Payments" },
  { role: "booking-forms", pattern: /calendly|typeform|jotform|tally\.so|acuityscheduling|fareharbor|mindbody|opentable|resy|formspree|google\.com\/recaptcha|hcaptcha|turnstile/i, name: "Booking / forms" },
  { role: "embed", pattern: /maps\.googleapis|maps\.gstatic|youtube(-nocookie)?\.com|ytimg\.com|player\.vimeo|vimeo\.com|instagram\.com\/embed|platform\.twitter|w\.soundcloud|open\.spotify\.com\/embed/i, name: "Embed" },
  { role: "fonts", pattern: /use\.typekit|fonts\.googleapis|fonts\.gstatic|kit\.fontawesome/i, name: "Web fonts" },
  { role: "framework-runtime", pattern: /\/_next\/|\/_nuxt\/|\/_astro\/|\/wp-includes\/|\/wp-content\/plugins\/|wixstatic|parastorage|squarespace|webflow\.|framerusercontent|framer\.com\/m\/|shopify|cdn\.shopify|static\.wixstatic/i, name: "Platform runtime" },
  { role: "library", pattern: /jquery|bootstrap|gsap|lenis|swiper|slick|aos(\.min)?\.js|lottie|three(\.module)?(\.min)?\.js|alpine|htmx|cdnjs|jsdelivr|unpkg/i, name: "Library" },
];

const DATA = /\.(json|bin|wasm|glb|gltf|txt|csv|xml|riv|lottie)(\?|$)/i;

export interface Classified {
  role: ScriptRole;
  name: string; // human name: "Google Analytics", "jquery 3.6.0", "site code"
  advice: string;
}

/** Classify a script or data URL. `resourceType` is Playwright's (script, fetch, xhr, other...). */
export function classifyScript(url: string, pageOrigin: string, resourceType: string): Classified {
  for (const r of RULES) {
    if (r.pattern.test(url)) {
      const name = r.role === "library" ? libraryName(url) ?? r.name : r.name;
      return { role: r.role, name, advice: ADVICE[r.role] };
    }
  }
  if (resourceType !== "script" && (DATA.test(url) || resourceType === "fetch" || resourceType === "xhr" || resourceType === "other")) {
    return { role: "runtime-data", name: fileName(url), advice: ADVICE["runtime-data"] };
  }
  let sameSite = false;
  try {
    sameSite = new URL(url).hostname.replace(/^www\./, "") === new URL(pageOrigin).hostname.replace(/^www\./, "");
  } catch {
    sameSite = url.startsWith("inline:");
  }
  if (sameSite || url.startsWith("inline:")) return { role: "site-code", name: url.startsWith("inline:") ? "inline script" : fileName(url), advice: ADVICE["site-code"] };
  return { role: "library", name: hostOf(url), advice: ADVICE.library };
}

/** "jquery-3.6.0.min.js" -> "jquery 3.6.0". Pure. */
export function libraryName(url: string): string | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const file = path.split("/").filter(Boolean);
  const m = /([a-z][a-z0-9.-]*?)[-.@/]v?(\d+\.\d+(?:\.\d+)?)/i.exec(file.slice(-3).join("/"));
  if (m) return `${m[1].replace(/[./-]+$/, "").split("/").pop()} ${m[2]}`;
  const last = file.pop();
  return last ? last.replace(/(\.min)?\.m?js$/i, "") : null;
}

function fileName(url: string): string {
  return url.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? url;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 40);
  }
}

/**
 * Where a fetched script or data file is saved under source-scripts/. A path
 * without an extension gets one from its content, so /customers (a file) and
 * /customers/team (inside a folder of the same name) can both be saved.
 */
export function scriptSavePath(url: string, resourceType: string, body: Buffer | string): string {
  const u = new URL(url);
  let path = `${u.hostname}${u.pathname.endsWith("/") ? `${u.pathname}index` : u.pathname}`;
  if (!/\.[a-z0-9]{1,8}$/i.test(path.split("/").pop() ?? "")) {
    const head = (typeof body === "string" ? body.slice(0, 64) : body.subarray(0, 64).toString("utf8")).trimStart();
    path += resourceType === "script" ? ".js" : /^[[{]/.test(head) ? ".json" : ".txt";
  }
  return fitPath(path.replace(/[^a-zA-Z0-9._/-]/g, "_"));
}
