// Markdown summary of `npm run ship`, written to research/<site>/ship-report.md.

import type { ImageResult } from "./images.ts";
import type { BrokenLink } from "./link-check.ts";
import type { Redirect } from "./redirects.ts";
import type { FoundForm } from "./site-services.ts";

export interface ShipReport {
  dir: string;
  images: { pagesChanged: number; tagsChanged: number; images: ImageResult[]; encoded: number; payloadsChanged: number } | null;
  redirects: Redirect[];
  hostingFiles: { file: string; written: boolean }[];
  stubs: string[];
  seoFiles: string[]; // robots.txt / sitemap.xml written this run
  /** --forms and --analytics: null when neither was asked for. */
  services: { forms: string | null; analytics: string | null; found: FoundForm[]; pagesChanged: number; files: string[] } | null;
  broken: BrokenLink[];
}

export const kb = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`);

export function renderShipReport(r: ShipReport): string {
  const lines = [`# Ship report`, ``, `Build folder: \`${r.dir}\``, ``];
  lines.push(r.broken.length ? `**FAIL: ${r.broken.length} broken internal link(s).**` : `**PASS: no broken internal links.**`, ``);

  lines.push(`## Images`, ``);
  if (!r.images) lines.push(`Skipped (--no-images).`, ``);
  else if (!r.images.images.length) lines.push(`No same-site images found.`, ``);
  else {
    const resized = r.images.images.filter((i) => i.variants.length);
    lines.push(`${resized.length} of ${r.images.images.length} image(s) got responsive WebP versions; ${r.images.tagsChanged} <img> tag(s) on ${r.images.pagesChanged} page(s) updated${r.images.payloadsChanged ? `, plus ${r.images.payloadsChanged} Next.js navigation payload(s)` : ""}; ${r.images.encoded} version(s) encoded this run, the rest from the cache.`, ``);
    lines.push(`| Image | Original | Versions |`, `| --- | --- | --- |`);
    for (const i of r.images.images) {
      const versions = i.variants.length ? i.variants.map((v) => `${v.width}w ${kb(v.bytes)}`).join(", ") : `none: ${i.skipped}`;
      lines.push(`| \`${i.path}\` | ${kb(i.originalBytes)} | ${versions} |`);
    }
    lines.push(``);
  }

  lines.push(`## Redirects from old URLs`, ``);
  if (!r.redirects.length) lines.push(`None needed: every captured page keeps its path.`, ``);
  else {
    lines.push(...r.redirects.map((x) => `- \`${x.from}\` -> \`${x.to}\``), ``);
    if (r.stubs.length) lines.push(`Fallback pages written for hosts that ignore redirect files: ${r.stubs.map((s) => `\`${s}\``).join(", ")}.`, ``);
  }

  lines.push(`## Hosting files`, ``);
  for (const h of r.hostingFiles) lines.push(`- \`${h.file}\`: ${h.written ? "written" : "kept yours (you wrote one in the source folder)"}`);
  for (const f of r.seoFiles) lines.push(`- \`${f}\`: written`);
  lines.push(``, `\`vercel.json\` is for Vercel, \`_headers\` and \`_redirects\` for Netlify and Cloudflare Pages. If Vercel builds this project from the repo, copy \`vercel.json\` to the repo root.`, ``);

  if (r.services) lines.push(...renderServices(r.services));

  if (r.broken.length) {
    lines.push(`## Broken links`, ``, `| Page | Link |`, `| --- | --- |`, ...r.broken.map((b) => `| \`${b.file}\` | \`${b.link}\` |`), ``);
  }
  return lines.join("\n");
}

const PROVIDERS: Record<string, string> = { netlify: "Netlify Forms", formspree: "Formspree", plausible: "Plausible", umami: "Umami", cloudflare: "Cloudflare Web Analytics", vercel: "Vercel Web Analytics" };

function renderServices(s: NonNullable<ShipReport["services"]>): string[] {
  const lines = [`## Forms and analytics`, ``];
  if (s.analytics) lines.push(`- Analytics: ${PROVIDERS[s.analytics]} snippet in the <head> of every page.${s.analytics === "vercel" ? " Turn on Web Analytics for the project in the Vercel dashboard; it only counts on Vercel." : ""}`);
  if (s.forms && !s.found.length) lines.push(`- Forms: no forms found (search forms are left alone). Nothing to wire.`);
  if (s.forms && s.found.length) {
    lines.push(`- Forms: ${s.found.length} form(s) now send to ${PROVIDERS[s.forms]}, with a spam trap field and an in-place thank-you message:`);
    for (const f of s.found) lines.push(`  - \`${f.name}\` on \`${f.page}\`: ${f.fields.map((x) => `\`${x}\``).join(", ")}`);
    if (s.forms === "netlify") lines.push(`- \`__forms.html\` registers these forms with Netlify at deploy time. Turn on form detection once in the Netlify dashboard (Forms). Submissions only work on Netlify.`);
    else lines.push(`- Formspree emails each message to the address on your Formspree form. The first submission asks you to confirm it.`);
  }
  lines.push(`- ${s.pagesChanged} page(s) changed${s.files.length ? `; written: ${s.files.map((f) => `\`${f}\``).join(", ")}` : ""}.`, ``);
  return lines;
}
