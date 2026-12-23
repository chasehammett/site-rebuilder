// Writing a browser edit back into Next.js source. The page's text lives in
// JSX, where the same words can be spread over lines, joined with {" "} or
// written with entities, so the old text is searched with those variations
// allowed. A change is made only when there is exactly one match; otherwise
// the editor says so, and the place to edit by hand.

import { escapeQuoted, escapeText, matchesOutsideTags, textPattern } from "./text-match.ts";

export interface SourceFile {
  path: string;
  content: string;
}

export type ReplaceResult = { ok: true; path: string; content: string } | { ok: false; reason: string };

function replaceUnique(files: SourceFile[], pattern: RegExp, render: (content: string, index: number, match: string) => string, label: string): ReplaceResult {
  const hits: { file: SourceFile; index: number; match: string }[] = [];
  for (const file of files) for (const m of matchesOutsideTags(file.content, pattern, false)) hits.push({ file, index: m.index, match: m.text });
  if (hits.length === 0) return { ok: false, reason: `${label} was not found in src/ (it may come from data or be built in code)` };
  if (hits.length > 1) return { ok: false, reason: `${label} appears ${hits.length} times (${[...new Set(hits.map((h) => h.file.path))].join(", ")}); edit it by hand` };
  const { file, index, match } = hits[0];
  return { ok: true, path: file.path, content: file.content.slice(0, index) + render(file.content, index, match) + file.content.slice(index + match.length) };
}

const short = (s: string): string => (s.length > 40 ? `"${s.slice(0, 37)}..."` : `"${s}"`);

/** Replace the one occurrence of oldText with newText. */
export function replaceText(files: SourceFile[], oldText: string, newText: string): ReplaceResult {
  if (!oldText.trim()) return { ok: false, reason: "empty text cannot be located" };
  return replaceUnique(files, textPattern(oldText), (content, index) => {
    const before = content[index - 1];
    const quote = before === '"' || before === "'" || before === "`" ? before : null;
    return quote ? escapeQuoted(newText.trim(), quote) : escapeText(newText.trim(), true);
  }, short(oldText.trim()));
}

/** Replace the one occurrence of an image path (a src attribute or import string). */
export function replaceSrc(files: SourceFile[], oldSrc: string, newSrc: string): ReplaceResult {
  if (!oldSrc) return { ok: false, reason: "the image has no src to replace" };
  const escaped = oldSrc.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return replaceUnique(files, new RegExp(`(?<=["'\`])${escaped}(?=["'\`])`, "g"), () => newSrc, short(oldSrc));
}
