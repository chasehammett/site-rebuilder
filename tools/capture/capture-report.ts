// The markdown a builder reads after capture: brief.md (what to build),
// content.md (the exact copy) and specs.md (measured element styles).

import { bullets, formatBytes, mdTable } from "../shared/markdown.ts";
import type { DesignInfo } from "../shared/page-probes.ts";
import type { AssetRecord } from "./assets.ts";
import type { PageCapture } from "./capture-page.ts";
import type { ScriptEntry } from "./scripts.ts";
import { sceneBoundaries } from "./scene-timeline.ts";

export interface ReportContext {
  capture: PageCapture;
  assets: Map<string, AssetRecord>;
  breakpoints: { px: number; count: number }[];
  keyframes: string[];
  siteProblems: string[];
  scripts: ScriptEntry[]; // scripts and data files this page loaded
}

const localPath = (assets: Map<string, AssetRecord>) => (u: string): string => assets.get(u)?.publicPath ?? `${u} (not captured)`;

export function renderBrief({ capture: c, assets, breakpoints, keyframes, siteProblems, scripts }: ReportContext): string {
  const d = c.design.desktop ?? Object.values(c.design)[0];
  const m = c.design.mobile;
  const local = localPath(assets);
  const desk = c.viewports.find((v) => v.name === "desktop") ?? c.viewports[0];
  const out: string[] = [];

  out.push(`# Capture brief: ${c.finalUrl}`, "");
  out.push(`Captured ${c.capturedAt} by \`npm run capture\`. Every number here was measured from the live page.`, "");
  out.push("Files next to this brief: `content.md` (exact copy), `specs.md` (element styles), `fonts.css` (font rules), `audit.md` (issues to fix in the rebuild), `screens/` (full pages, scroll frames, section crops).", "");

  out.push("## Viewports", "");
  out.push(mdTable(["Viewport", "Width", "Page height", "Sections", "Full page", "Scroll frames"],
    c.viewports.map((v) => [v.name, v.width, v.height, v.sections.length, v.distorted ? `${v.fullScreenshot} (distorted)` : v.fullScreenshot, `${v.frames.length} in screens/frames/`])));
  out.push("Scroll frames are viewport screenshots one screen apart: what a visitor sees, including pinned scenes. Trust them over the full-page image when the two disagree.", "");

  out.push(`## Sections (${desk.name})`, "");
  out.push("Mark each rebuilt section with `data-clone-section=\"<id>\"` so compare can score it section by section.", "");
  out.push(mdTable(["Id", "Label", "Top", "Height", "Background", "Position", "Heading", "Crop"],
    desk.sections.map((s) => {
      const id = s.name.slice(0, 3);
      return [id, s.name.slice(4), s.box.y, s.box.h, s.backgroundImage ? `${s.background} + image` : s.background, s.position, s.heading, `screens/sections/${desk.name}-${id}.png`];
    })));
  for (const v of c.viewports) {
    if (v !== desk && v.sections.length !== desk.sections.length) {
      out.push(`> ${v.name}: ${v.sections.length} sections vs ${desk.sections.length} on ${desk.name}; the layout restructures here.`, "");
    }
  }

  if (c.scenes.length) {
    out.push("## Scroll scenes", "");
    out.push("Pinned stages that change as you scroll. Rebuild each with `PinnedScenes` (Next.js) or `data-pinned` (plain HTML); see docs/clone-kit.md.", "");
    for (const sc of c.scenes) {
      out.push(`### ${sc.viewport}: ${sc.track.name}`, "");
      out.push(mdTable(["Track top", "Track height", "Sticky top", "Stage height", "Pinned scroll range"],
        [[sc.track.trackTop, sc.track.trackHeight, sc.track.stickyTop, sc.track.stickyHeight, `${sc.scrollStart}-${sc.scrollEnd}px`]]));
      out.push(mdTable(["Progress", "On stage"], sc.timeline.map((t) => [`${Math.round(t.from * 100)}%-${Math.round(t.to * 100)}%`, t.label || "(transition)"])));
      out.push(`Scene boundaries: \`[${sceneBoundaries(sc.timeline).join(", ")}]\``, "");
      if (sc.curves.some((c) => c.curve.some(([, o]) => o > 0.05 && o < 0.95))) {
        out.push("Scenes crossfade with scroll position. Pass these as `curves` (one per scene, in order) for an exact match:", "");
        out.push("```json", JSON.stringify(sc.curves.map((c) => c.curve)), "```", "");
        out.push(mdTable(["Scene", "Opacity points (progress: opacity)"], sc.curves.map((c) => [c.label, c.curve.map(([p, o]) => `${p}: ${o}`).join(", ")])));
      }
      if (sc.sequence) out.push(`Canvas animation recorded as ${sc.sequence.frames} frames (${sc.sequence.width}x${sc.sequence.height} ${sc.sequence.format}) at \`${sc.sequence.publicPath}/frame-NNN.${sc.sequence.format}\`. Frame i corresponds to progress i/${sc.sequence.frames - 1}.`, "");
      if (sc.video) out.push(`Scroll-scrubbed video ${sc.video.fromStream ? `${sc.video.src} (saved from the segments the page streamed)` : local(sc.video.src)}: time ${sc.video.times[0]}s at the start to ${sc.video.times.at(-1)}s at the end.`, "");
    }
  }

  if (d) {
    const typoHead = ["Family", "Size", "Weight", "Line height", "Tracking", "Case", "Tags", "Share", "Sample"];
    out.push("## Typography (by amount of text)", "", mdTable(typoHead, typoRows(d)));
    if (m) out.push("Mobile:", "", mdTable(typoHead, typoRows(m).slice(0, 8)));

    out.push("## Fonts", "");
    out.push(`Loaded faces: ${[...new Set(d.loadedFonts.map((f) => `${f.family} ${f.weight} ${f.style}`))].join(", ") || "none (system fonts only)"}. Paste \`fonts.css\` into the site stylesheet.`, "");

    out.push("## Color", "");
    const total = d.textColors.reduce((n, x) => n + x.chars, 0) || 1;
    out.push(mdTable(["Text color", "Share"], d.textColors.map((x) => [x.value, `${Math.round((x.chars / total) * 100)}%`])));
    out.push(mdTable(["Background", "Area (px²)"], d.backgrounds.map((b) => [b.value, b.area.toLocaleString("en-US")])));

    out.push("## Layout", "");
    out.push(`Centered container widths at ${desk.width}px: ${d.containers.map((x) => `${x.width}px (x${x.count})`).join(", ") || "none detected"}.`, "");
    out.push(`Media-query breakpoints in the source CSS: ${breakpoints.map((b) => `${b.px}px (x${b.count})`).join(", ") || "none found"}.`, "");
    if (d.fixed.length) out.push(mdTable(["Fixed/sticky element", "Position", "Box"], d.fixed.map((f) => [f.name, f.position, `${f.box.w}x${f.box.h} at y=${f.box.y}`])));

    out.push("## Behaviour to reproduce", "");
    out.push(`Motion libraries: ${d.motion.libraries.join(", ") || "none detected"}. Animations running at rest: ${d.motion.runningAnimations}. CSS keyframes: ${keyframes.slice(0, 15).join(", ") || "none"}.`, "");
    out.push(mdTable(["Control", "Label"], d.interactive.map((i) => [i.kind, i.label])));
    out.push(`Hover states: ${c.hovers.length} distinct controls change on hover${c.hovers.some((h) => h.reveals) ? `, ${c.hovers.filter((h) => h.reveals).length} open a menu` : ""}. Details per section in \`specs.md\`.`, "");
    if (d.forms.length) out.push(mdTable(["Form action", "Method", "Fields"], d.forms.map((f) => [f.action, f.method, f.fields.join(", ")])));
    if (d.videos.length) out.push(mdTable(["Video", "Poster", "Autoplay", "Loop", "Muted"], d.videos.map((v) => [local(v.src), v.poster ? local(v.poster) : "", v.autoplay, v.loop, v.muted])));

    out.push("## Metadata", "");
    out.push(mdTable(["Field", "Value"], [
      ["title", d.meta.title], ["lang", d.meta.lang], ["description", d.meta.description],
      ["og:image", d.meta.ogImage ? local(new URL(d.meta.ogImage, c.finalUrl).href) : ""],
      ["canonical", d.meta.canonical], ["theme-color", d.meta.themeColor],
      ["icons", [...new Set(d.meta.icons)].map(local).join(", ")],
    ]));

    const origin = new URL(c.finalUrl).origin;
    const internal = new Set<string>();
    for (const s of desk.sections) for (const l of s.links) if (l.href.startsWith(origin)) internal.add(new URL(l.href).pathname);
    out.push("## Other pages linked from here", "", bullets([...internal].sort()));
  }

  if (scripts.length) {
    out.push("## Scripts", "", "What this page runs and what to do with each. Full catalog and copies: `../../scripts.md`.", "");
    const data = scripts.filter((e) => e.role === "runtime-data" && e.resourceType !== "inline");
    const rows = scripts.filter((e) => !data.includes(e)).map((e) => [e.role, e.name, e.loading, e.advice]);
    if (data.length) {
      const biggest = [...data].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((e) => `${e.name} ${formatBytes(e.bytes)}`).join(", ");
      rows.push(["runtime-data", `${data.length} files, ${formatBytes(data.reduce((n, e) => n + e.bytes, 0))} (largest: ${biggest})`, "fetched by scripts", data[0].advice]);
    }
    out.push(mdTable(["Role", "Name", "Loading", "What to do"], rows));
  }

  out.push("## Problems found during capture", "", bullets([...c.problems, ...siteProblems]));
  return out.join("\n");
}

function typoRows(d: DesignInfo): unknown[][] {
  const total = d.typography.reduce((n, t) => n + t.chars, 0) || 1;
  return d.typography.slice(0, 12).map((t) => [
    t.family.split(",")[0].replace(/["']/g, ""), t.size, t.weight, t.lineHeight, t.letterSpacing, t.transform,
    t.tags.join(" "), `${Math.round((t.chars / total) * 100)}%`, t.sample,
  ]);
}

export function renderContent({ capture: c, assets }: ReportContext): string {
  const desk = c.viewports.find((v) => v.name === "desktop") ?? c.viewports[0];
  const local = localPath(assets);
  const out: string[] = [`# Content: ${c.finalUrl}`, "", "Verbatim copy, links and images per section, in page order. Use this text; do not paraphrase.", ""];
  for (const s of desk.sections) {
    out.push(`## ${s.name}`, "", "```text", s.text.trim(), "```", "");
    if (s.images.length) out.push("Images:", ...s.images.map((i) => `- ${local(i.src)} (alt: "${i.alt}", shown ${i.w}x${i.h})`), "");
    if (s.backgroundImage) out.push(`Background image: ${local(s.backgroundImage)}`, "");
    if (s.links.length) out.push("Links:", ...s.links.map((l) => `- [${l.text || "(no text)"}](${l.href})`), "");
  }
  const scenes = c.scenes.filter((s) => s.viewport === "desktop");
  if (scenes.length) {
    out.push("## Scene copy", "", "Text that only appears as the visitor scrolls a pinned stage, in order:", "");
    for (const sc of scenes) out.push(...sc.timeline.filter((t) => t.label).map((t) => `- ${t.label}`), "");
  }
  return out.join("\n");
}

export function renderSpecs({ capture: c }: ReportContext): string {
  const out: string[] = [`# Element specs: ${c.finalUrl}`, "", "Boxes are page coordinates (x, y from the top of the document) at that viewport. Build to these numbers.", ""];
  if (c.hovers.length) {
    out.push("## Hover states (desktop)", "", "One row per distinct control. Reproduce the change and its transition.", "");
    out.push(mdTable(["Control", "Changes on hover", "Transition", "Opens"], c.hovers.map((h) => [
      h.label, h.changes.map((x) => `${x.prop}: ${x.from} -> ${x.to}`).join("; ") || "(no style change)", h.transition || "instant", h.reveals ? `${h.reveals} links` : "",
    ])));
  }
  for (const v of c.viewports.filter((x) => x.name === "desktop" || x.name === "mobile")) {
    out.push(`## ${v.name} (${v.width}px)`, "");
    for (const s of v.sections) {
      out.push(`### ${s.name}: ${s.box.w}x${s.box.h} at y=${s.box.y}, ${s.position}, bg ${s.background}`, "");
      out.push(mdTable(["El", "Text", "Box", "Font", "Color", "Bg", "Padding", "Radius", "Border"],
        s.elements.map((e) => [e.tag, e.text, `${e.box.w}x${e.box.h} @ ${e.box.x},${e.box.y}`, e.font, e.color, e.background, e.padding, e.radius, e.border])));
    }
  }
  return out.join("\n");
}

