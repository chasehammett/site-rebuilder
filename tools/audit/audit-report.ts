// Markdown for audit results, and the before/after comparison used to prove
// the rebuild fixed what the source got wrong.

import { bullets, mdTable } from "../shared/markdown.ts";
import type { Category, FixWhere, Issue, Severity } from "./types.ts";

const SEVERITIES: Severity[] = ["high", "medium", "low"];
const CATEGORIES: Category[] = ["Accessibility", "SEO", "Performance", "Reliability", "Security", "Content", "Conversion"];
const WHERE_LABEL: Record<FixWhere, string> = {
  rebuild: "Fix in the rebuild",
  hosting: "Fix in hosting / deploy settings",
  owner: "Needs the site owner",
};

export function renderAudit(title: string, issues: Issue[], pages: string[]): string {
  const out: string[] = [`# ${title}`, ""];
  out.push(`Audited ${pages.length} page${pages.length === 1 ? "" : "s"} at desktop (1440px) and mobile (390px) on ${new Date().toISOString().slice(0, 10)}.`, "");
  out.push("Automated checks find real problems but not every problem: they cannot judge copy quality, keyboard flow or whether content is accurate.", "");

  out.push("## Summary", "");
  const count = (c: Category, s: Severity): number => issues.filter((i) => i.category === c && i.severity === s).length;
  out.push(mdTable(["Category", "High", "Medium", "Low"], CATEGORIES.map((c) => [c, count(c, "high"), count(c, "medium"), count(c, "low")])));

  for (const where of ["rebuild", "hosting", "owner"] as FixWhere[]) {
    const list = issues.filter((i) => i.fixWhere === where);
    if (!list.length) continue;
    out.push(`## ${WHERE_LABEL[where]}`, "");
    for (const sev of SEVERITIES) {
      for (const i of list.filter((x) => x.severity === sev)) {
        out.push(`### [${sev.toUpperCase()}] ${i.title}`, "");
        out.push(`\`${i.id}\` · ${i.category} · ${i.count} occurrence${i.count === 1 ? "" : "s"}`, "");
        out.push(`${i.detail}`, "", `**Fix:** ${i.fix}`, "");
        out.push(bullets(i.where.concat(i.count > i.where.length ? [`...and ${i.count - i.where.length} more`] : [])));
      }
    }
  }
  if (!issues.length) out.push("No issues found by the automated checks.", "");
  return out.join("\n");
}

export interface AuditDiff {
  fixed: Issue[];
  remaining: Issue[];
  introduced: Issue[];
}

/**
 * Normalise an example location so the same spot matches on the source and
 * the rebuild: drop origins, trailing slashes, spacing differences and the
 * "linked from" list (which depends on how many pages were audited). Pure.
 */
export function locationKey(where: string): string {
  return where
    .replace(/\s*\(linked from [^)]*\)$/, "")
    .replace(/https?:\/\/[^/\s]+/g, "")
    .replace(/\/(?=[\s:]|$)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Source issues vs rebuild issues, matched by check id and location: the
 * same check firing on a different element of the rebuild is a new issue.
 */
export function diffAudits(source: Issue[], rebuild: Issue[]): AuditDiff {
  const keys = (i: Issue): string[] => (i.where.length ? i.where : [""]).map((w) => `${i.id}|${locationKey(w)}`);
  const sourceKeys = new Set(source.flatMap(keys));
  const rebuildKeys = new Set(rebuild.flatMap(keys));
  return {
    fixed: source.filter((i) => !keys(i).some((k) => rebuildKeys.has(k))),
    remaining: rebuild.filter((i) => keys(i).some((k) => sourceKeys.has(k))),
    introduced: rebuild.filter((i) => !keys(i).some((k) => sourceKeys.has(k))),
  };
}

export function renderAuditDiff(title: string, d: AuditDiff): string {
  const row = (i: Issue): unknown[] => [i.severity, i.category, i.title, i.fixWhere, i.where[0] ?? ""];
  const head = ["Severity", "Category", "Issue", "Fix where", "Example"];
  return [
    `# ${title}`, "",
    `Fixed: ${d.fixed.length} · Still present: ${d.remaining.length} · New in the rebuild: ${d.introduced.length}`, "",
    "## New in the rebuild (fix these before delivery)", "", mdTable(head, d.introduced.map(row)),
    "## Still present", "", "Issues marked hosting or owner cannot be fixed in code; list them for the client.", "", mdTable(head, d.remaining.map(row)),
    "## Fixed by the rebuild", "", mdTable(head, d.fixed.map(row)),
  ].join("\n");
}
