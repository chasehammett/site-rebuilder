// Every audit check, in report order. Each check is a pure function from
// gathered facts to issues, so it can be unit tested without a browser.

import type { Issue, PageFacts, SiteFacts } from "../types.ts";
import { accessibilityChecks } from "./accessibility.ts";
import { contentChecks } from "./content.ts";
import { conversionChecks, firstScreenChecks } from "./conversion.ts";
import { performanceChecks } from "./performance.ts";
import { reliabilityChecks, siteReliabilityChecks } from "./reliability.ts";
import { securityChecks, siteSecurityChecks } from "./security.ts";
import { seoChecks, siteSeoChecks } from "./seo.ts";

/** Checks that only make sense once per page (not per viewport). */
const PER_PAGE = [seoChecks, securityChecks, contentChecks, conversionChecks];
/** Checks whose result depends on the viewport (layout, tap targets, timing). */
const PER_VIEWPORT = [accessibilityChecks, performanceChecks, reliabilityChecks, firstScreenChecks];

export function checkPage(byViewport: PageFacts[]): Issue[] {
  const primary = byViewport.find((f) => f.viewport === "desktop") ?? byViewport[0];
  const issues = PER_PAGE.flatMap((check) => check(primary));
  for (const facts of byViewport) issues.push(...PER_VIEWPORT.flatMap((check) => check(facts)));
  return mergeIssues(issues);
}

export function checkSite(site: SiteFacts): Issue[] {
  return [...siteSeoChecks(site), ...siteReliabilityChecks(site), ...siteSecurityChecks(site)];
}

const RANK = { high: 0, medium: 1, low: 2 };

/** Combine issues with the same id (e.g. found at two viewports or on several pages). */
export function mergeIssues(issues: Issue[]): Issue[] {
  const by = new Map<string, Issue>();
  for (const i of issues) {
    const seen = by.get(i.id);
    if (!seen) {
      by.set(i.id, { ...i, where: [...i.where] });
      continue;
    }
    const fresh = i.where.filter((w) => !seen.where.includes(w));
    seen.where = [...seen.where, ...fresh].slice(0, 8);
    seen.count += fresh.length ? i.count : 0;
    const worse = RANK[i.severity] < RANK[seen.severity];
    const bigger = RANK[i.severity] === RANK[seen.severity] && (i.magnitude ?? 0) > (seen.magnitude ?? 0);
    if (worse || bigger) {
      seen.severity = i.severity;
      seen.title = i.title;
      seen.magnitude = i.magnitude;
    }
  }
  return sortIssues([...by.values()]);
}

export function sortIssues(issues: Issue[]): Issue[] {
  return [...issues].sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
}
