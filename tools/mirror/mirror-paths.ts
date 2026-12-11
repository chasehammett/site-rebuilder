// Pure rules for the offline mirror: where each URL is stored, and how
// absolute links to the site are made relative so the copy runs anywhere.

const TEXT = /\.(html?|css|m?js|json|svg|xml|txt|webmanifest|map)$/i;

const sameSite = (a: URL, b: URL): boolean => a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "");

/** File extension for a content type, for files whose URL has none. */
export function extensionFor(contentType: string): string {
  const t = contentType.split(";")[0].trim().toLowerCase();
  const known: Record<string, string> = {
    "text/css": "css", "text/html": "html", "text/plain": "txt", "text/xml": "xml", "application/xml": "xml",
    "application/json": "json", "text/javascript": "js", "application/javascript": "js", "application/x-javascript": "js",
    "image/svg+xml": "svg", "application/manifest+json": "webmanifest",
  };
  if (known[t]) return known[t];
  if (/\+json$/.test(t)) return "json";
  const sub = /^(?:image|font|video|audio)\/([a-z0-9-]+)$/.exec(t)?.[1];
  return sub ? sub.replace(/^x-/, "").replace("jpeg", "jpg").replace("quicktime", "mov") : "bin";
}

/** Marker for files stored under an added extension; the static server looks for it. */
export const ADDED_EXTENSION = ".__file.";

/**
 * File path inside the mirror for a URL of the mirrored site, or null for
 * other sites. Pages become folder/index.html so /about and /about/ both work.
 * Other files without an extension (/wss/fonts, /api/items) get one from their
 * content type, stored as fonts.__file.css: the same URL can also be a folder
 * (/wss/fonts/a.woff2), and the server needs the type to send it correctly.
 */
export function mirrorPath(url: string, origin: string, isDocument: boolean, contentType?: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !sameSite(u, new URL(origin))) return null;
  let path = decodeURIComponent(u.pathname).replace(/\/{2,}/g, "/");
  if (path.split("/").some((seg) => seg === "..")) return null;
  if (path.endsWith("/")) path += "index.html";
  else if (isDocument && !/\.[a-z0-9]{1,6}$/i.test(path)) path += "/index.html";
  else if (contentType !== undefined && !/\.[a-z0-9]{1,6}$/i.test(path)) path += `${ADDED_EXTENSION}${extensionFor(contentType)}`;
  // A path segment too long for a file name (tracking pixels pack hundreds of characters into one)
  // cannot be stored at its real path, and the mirror serves files only at their real paths: skip it.
  if (path.split("/").some((segment) => Buffer.byteLength(segment) > 240)) return null;
  return path.replace(/^\//, "");
}

export function isText(path: string, contentType = ""): boolean {
  return TEXT.test(path) || /^(text\/|application\/(javascript|json|xml|manifest))/i.test(contentType);
}

/**
 * Stands for the mirror's own origin in copied files. mirror-serve replaces it
 * with http://<host:port> on every text response, so code that needs an
 * absolute URL (Next.js runs new URL(assetPrefix)) still gets one.
 */
export const MIRROR_ORIGIN = "__MIRROR_ORIGIN__";

/**
 * Point absolute URLs of the site ("https://www.site.com/a", http or https, www
 * or not, also JSON-escaped) at the mirror's own origin. They become
 * MIRROR_ORIGIN, which mirror-serve turns into http://<host:port>, so code that
 * builds or parses absolute URLs keeps working. (Making them root-relative
 * broke that: a bare "https://site.com" became "/", and "/" + "/path" is not a URL.)
 */
export function rewriteOrigins(text: string, origin: string): string {
  const host = new URL(origin).hostname.replace(/^www\./, "").replace(/\./g, "\\.");
  return text
    .replace(new RegExp(`(?:https?:)?\\/\\/(?:www\\.)?${host}(?=[/"'\\s)?#]|$)`, "gi"), MIRROR_ORIGIN)
    .replace(new RegExp(`(?:https?:)?\\\\/\\\\/(?:www\\.)?${host}(?=\\\\/|["'])`, "gi"), MIRROR_ORIGIN);
}

// ---------------------------------------------------------------------------
// The site's own CDNs. Many sites serve their scripts, styles, fonts and images
// from a second domain (Stripe from b.stripecdn.com). Offline, those requests
// either fail or are blocked by CORS on localhost, so the mirror copies them
// under /_ext/<host>/ and points every reference there.

/** Tracking and advertising hosts: never copied, even when they serve images or scripts. */
const TRACKERS = /(google-analytics|googletagmanager|doubleclick|googlesyndication|googleadservices|facebook\.(com|net)|fbcdn|analytics\.twitter|ads-twitter|t\.co$|linkedin|licdn|hotjar|segment\.(io|com)|mixpanel|amplitude|hubspot|hs-analytics|clarity\.ms|bing\.com|bat\.bing|tiktok|snapchat|pinterest|reddit|quora|criteo|taboola|outbrain|yahoo|ml-api|demdex|omtrdc|adobedtm|optimizely|sentry|newrelic|nr-data|datadoghq|fullstory|intercom|cookielaw|onetrust|cookiebot|recaptcha|gstatic\.com\/recaptcha)/i;

/** The name part of a site's domain: www.stripe.com -> stripe, shop.example.co.uk -> example. */
export function brandOf(origin: string): string {
  const labels = new URL(origin).hostname.replace(/^www\./, "").split(".");
  const n = labels.length;
  const secondLevel = n >= 3 && labels[n - 1].length === 2 && /^(co|com|org|net|ac|gov|edu)$/.test(labels[n - 2]);
  return labels[secondLevel ? n - 3 : Math.max(0, n - 2)] ?? "";
}

/**
 * Hosts to copy: those that served the page a stylesheet or font (its design
 * depends on them), or whose name contains the site's (stripecdn.com for
 * stripe.com). Trackers are never copied.
 */
export function cdnHosts(responses: { url: string; type: string }[], origin: string): string[] {
  const brand = brandOf(origin);
  const own = new URL(origin).hostname.replace(/^www\./, "");
  const types = new Map<string, Set<string>>();
  for (const r of responses) {
    let host: string;
    try {
      host = new URL(r.url).hostname;
    } catch {
      continue;
    }
    if (host.replace(/^www\./, "") === own) continue;
    if (!types.has(host)) types.set(host, new Set());
    types.get(host)!.add(r.type);
  }
  return [...types.entries()]
    .filter(([host, t]) => !TRACKERS.test(host) && (t.has("stylesheet") || t.has("font") || (brand.length >= 3 && host.includes(brand))))
    .map(([host]) => host)
    .sort();
}

/** Where a CDN file is stored: https://b.cdn.com/a/x.js -> _ext/b.cdn.com/a/x.js */
export function externalPath(url: string, contentType?: string): string | null {
  const u = new URL(url);
  const inner = mirrorPath(url, u.origin, false, contentType);
  return inner === null ? null : `_ext/${u.hostname}/${inner}`;
}


/** Point absolute references to copied CDN hosts at the mirror's /_ext/<host>, including JSON-escaped ones (https:\/\/host). */
export function rewriteHosts(text: string, hosts: string[]): string {
  let out = text;
  for (const host of hosts) {
    const h = host.replace(/\./g, "\\.");
    out = out
      .replace(new RegExp(`(?:https?:)?//${h}(?=[/"'\\s)?#\\\\]|$)`, "gi"), `${MIRROR_ORIGIN}/_ext/${host}`)
      .replace(new RegExp(`(?:https?:)?\\\\/\\\\/${h}(?=\\\\/|["'])`, "gi"), `${MIRROR_ORIGIN}\\/_ext\\/${host}`);
  }
  return out;
}

/** In a stylesheet copied from a CDN, root-relative url(/x) meant the CDN's root: make it /_ext/<host>/x. */
export function rebaseRootRelative(css: string, host: string): string {
  return css
    .replace(/url\(\s*(["']?)\/(?!\/)/gi, `url($1/_ext/${host}/`)
    .replace(/@import\s+(["'])\/(?!\/)/gi, `@import $1/_ext/${host}/`);
}

/** Remove subresource-integrity hashes: rewritten files no longer match them and the browser would refuse to run them. */
export function stripIntegrity(html: string): string {
  return html.replace(/\s+integrity\s*=\s*("[^"]*"|'[^']*')/gi, "");
}

/**
 * JSONP requests (?callback=jQuery123_456) return a script that calls a
 * function named in the request, and the name changes on every page load. A
 * stored copy calls a function that no longer exists, so these always load live.
 */
export function isJsonp(url: string): boolean {
  try {
    const params = new URL(url).searchParams;
    return ["callback", "jsonp", "jsoncallback", "cb"].some((k) => /^[A-Za-z_$][\w$.]*$/.test(params.get(k) ?? ""));
  } catch {
    return false;
  }
}
