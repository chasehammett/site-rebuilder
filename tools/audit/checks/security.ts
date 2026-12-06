// Transport and browser-side security basics visible from outside.

import { issue, type Issue, type PageFacts, type SiteFacts } from "../types.ts";

/** Compare dotted versions numerically: -1, 0 or 1. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Library version ranges [from, below) with published XSS advisories. */
export const VULNERABLE_LIBRARIES: { name: string; from: string; below: string; advisory: string }[] = [
  { name: "jQuery", from: "0", below: "3.5.0", advisory: "CVE-2020-11022 / CVE-2020-11023 (XSS in HTML manipulation)" },
  { name: "Bootstrap", from: "0", below: "3.4.1", advisory: "CVE-2019-8331 (XSS in tooltip/popover data-template)" },
  { name: "Bootstrap", from: "4.0.0", below: "4.3.1", advisory: "CVE-2019-8331 (XSS in tooltip/popover data-template)" },
];

/** Security headers a response is missing (names as shown to people). */
export function missingSecurityHeaders(h: Record<string, string>): string[] {
  const missing: string[] = [];
  if (!h["strict-transport-security"]) missing.push("Strict-Transport-Security");
  if (!h["x-content-type-options"]) missing.push("X-Content-Type-Options");
  if (!h["content-security-policy"]) missing.push("Content-Security-Policy");
  if (!h["referrer-policy"]) missing.push("Referrer-Policy");
  if (!h["x-frame-options"] && !/frame-ancestors/i.test(h["content-security-policy"] ?? "")) missing.push("X-Frame-Options or CSP frame-ancestors");
  return missing;
}

export function securityChecks(f: PageFacts): Issue[] {
  const out: Issue[] = [];
  const page = new URL(f.url).pathname;
  const https = f.url.startsWith("https:");
  const h = f.headers;

  if (!https) {
    out.push(issue({ id: "sec/no-https", category: "Security", severity: "high", fixWhere: "hosting",
      title: "Page is served over plain HTTP", detail: "Browsers mark the site \"Not secure\", and anything typed into forms can be read in transit.",
      fix: "Host the rebuild on HTTPS (Vercel and Render do this automatically)." }, [page]));
  }

  const mixed = f.resources.filter((r) => https && r.url.startsWith("http:"));
  if (mixed.length) {
    out.push(issue({ id: "sec/mixed-content", category: "Security", severity: "high", fixWhere: "rebuild",
      title: "HTTPS page loads files over HTTP", detail: "Browsers block or warn about insecure files on a secure page.",
      fix: "Serve every asset over HTTPS (the rebuild uses local copies)." }, mixed.map((r) => `${page}: ${r.url}`)));
  }

  const insecureForms = f.forms.filter((x) => x.action.startsWith("http:"));
  if (insecureForms.length) {
    out.push(issue({ id: "sec/insecure-form", category: "Security", severity: "high", fixWhere: "rebuild",
      title: "Form submits over plain HTTP", detail: "Whatever visitors type is sent unencrypted.",
      fix: "Post to an HTTPS endpoint." }, insecureForms.map((x) => `${page}: ${x.action}`)));
  }

  if (https) {
    const missing = missingSecurityHeaders(h);
    if (missing.length) {
      out.push(issue({ id: "sec/headers", category: "Security", severity: missing.includes("Strict-Transport-Security") ? "medium" : "low", fixWhere: "hosting",
        title: `Missing security headers: ${missing.join(", ")}`, detail: "These headers stop downgrade attacks, MIME sniffing, clickjacking and referrer leaks at no cost.",
        fix: "Set them in the host config (vercel.json \"headers\" or the Render static site headers)." }, [page]));
    }
  }

  for (const lib of f.libraries) {
    const known = VULNERABLE_LIBRARIES.find((v) =>
      v.name === lib.name && compareVersions(lib.version, v.from) >= 0 && compareVersions(lib.version, v.below) < 0);
    if (known) {
      out.push(issue({ id: "sec/vulnerable-library", category: "Security", severity: "medium", fixWhere: "rebuild",
        title: `${lib.name} ${lib.version} has known vulnerabilities`, detail: `${known.advisory}; fixed in ${known.below}.`,
        fix: `Do not carry ${lib.name} into the rebuild; reimplement the behaviour or use ${known.below}+.` }, [page]));
    }
  }
  return out;
}

export function siteSecurityChecks(s: SiteFacts): Issue[] {
  if (s.httpRedirectsToHttps === false) {
    return [issue({ id: "sec/http-redirect", category: "Security", severity: "medium", fixWhere: "hosting",
      title: "http:// does not redirect to https://", detail: "People typing the bare domain land on an insecure copy.",
      fix: "Redirect all HTTP traffic to HTTPS at the host." }, [s.origin.replace("https:", "http:")])];
  }
  return [];
}
