// Finding elements in HTML source by position, so a change made in the
// browser can be written back to exactly the place it came from. A small
// scanner, not a full parser: it understands comments, raw-text elements
// (script, style, textarea), void elements and nesting, which is what is
// needed to find where an element's content starts and ends.

import { escapeText, matchesOutsideTags, textPattern } from "./text-match.ts";

export interface SourceElement {
  tag: string; // lower case
  start: number; // index of "<" of the start tag
  openEnd: number; // index just after ">" of the start tag
  closeStart: number; // index of "</" of the end tag (= openEnd for void elements)
  end: number; // index just after the end tag (= openEnd for void elements)
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "textarea", "title"]);

/** Start tags that close an open element of these kinds (HTML's optional end tags). */
const BLOCKS = ["address", "article", "aside", "blockquote", "div", "dl", "fieldset", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"];
const CLOSES: Record<string, string[]> = {
  li: ["li"], dt: ["dt", "dd"], dd: ["dt", "dd"], tr: ["tr", "td", "th"], td: ["td", "th"], th: ["td", "th"], option: ["option"],
  ...Object.fromEntries(BLOCKS.map((b) => [b, ["p"]])),
};

/** Index just after the ">" that ends the tag starting at `i`, skipping quoted attribute values. */
function tagEnd(html: string, i: number): number {
  let quote = "";
  for (let j = i + 1; j < html.length; j++) {
    const c = html[j];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return j + 1;
  }
  return html.length;
}

/** Every element in the document, in source order. Unclosed elements end where their parent ends. */
export function scanElements(html: string): SourceElement[] {
  const out: SourceElement[] = [];
  const open: SourceElement[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;
    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      i = close === -1 ? html.length : close + 3;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      i = tagEnd(html, lt);
      continue;
    }
    const closing = html[lt + 1] === "/";
    const name = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(html.slice(lt + (closing ? 2 : 1), lt + 40))?.[0]?.toLowerCase();
    if (!name) {
      i = lt + 1;
      continue;
    }
    const end = tagEnd(html, lt);
    if (closing) {
      // Close the nearest open element with this name, and anything left open inside it.
      for (let k = open.length - 1; k >= 0; k--) {
        if (open[k].tag !== name) continue;
        while (open.length > k) {
          const el = open.pop()!;
          el.closeStart = lt; // implicitly closed elements (an unclosed <p>) end here too
          el.end = el.tag === name ? end : lt;
        }
        break;
      }
      i = end;
      continue;
    }
    // An opening <li> closes an unclosed <li> before it, a block closes an open <p>, and so on.
    while (open.length && CLOSES[name]?.includes(open[open.length - 1].tag)) {
      const prev = open.pop()!;
      prev.closeStart = lt;
      prev.end = lt;
    }
    const el: SourceElement = { tag: name, start: lt, openEnd: end, closeStart: end, end };
    out.push(el);
    if (VOID.has(name) || html[end - 2] === "/") {
      i = end;
      continue;
    }
    if (RAW.has(name)) {
      const close = html.toLowerCase().indexOf(`</${name}`, end);
      el.closeStart = close === -1 ? html.length : close;
      el.end = close === -1 ? html.length : tagEnd(html, close);
      i = el.end;
      continue;
    }
    open.push(el);
    i = end;
  }
  for (const el of open) {
    el.closeStart = html.length;
    el.end = html.length;
  }
  return out;
}

/** Elements the editor can change: text containers and images, never document structure or scripts. */
const NOT_EDITABLE = new Set(["html", "head", "body", "script", "style", "noscript", "template", "svg", "path", "meta", "link", "title", "base", "iframe", "textarea", "select", "option"]);

/**
 * Mark elements with data-se="<file>|<start>" so the browser can say exactly
 * which source element was edited. Offsets refer to the original file;
 * attributes are inserted from the end so earlier offsets stay valid.
 */
export function annotate(html: string, file: string): string {
  const all = scanElements(html);
  const excluded = all.filter((e) => e.tag === "svg" || e.tag === "head" || e.tag === "template");
  const els = all.filter((e) => !NOT_EDITABLE.has(e.tag) && !excluded.some((x) => x.start < e.start && e.end <= x.end));
  let out = html;
  for (const el of [...els].reverse()) {
    const nameEnd = el.start + 1 + el.tag.length;
    out = `${out.slice(0, nameEnd)} data-se="${file.replace(/"/g, "&quot;")}|${el.start}"${out.slice(nameEnd)}`;
  }
  return out;
}

export interface TextChange {
  old: string; // the text node as the page showed it
  new: string; // the text node after editing
}

export interface SourceEdit {
  file?: string;
  start: number;
  tag: string;
  kind: "text" | "attr";
  changes?: TextChange[]; // kind "text": changed text runs inside the element
  attr?: string; // kind "attr": attribute to set
  value?: string | null; // null removes the attribute
}

export interface EditResult {
  html: string;
  applied: number;
  failed: { edit: SourceEdit; reason: string }[];
}

const escapeAttr = (v: string): string => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const quoteShort = (s: string): string => (s.length > 40 ? `"${s.slice(0, 37)}..."` : `"${s}"`);

/** Set, replace or remove one attribute in a start tag. An existing attribute keeps its place, so saved files change only where the edit was. */
export function setAttribute(startTag: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${name}(\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+))?(?=[\\s/>])`, "i");
  if (re.test(startTag)) return startTag.replace(re, value === null ? "" : ` ${name}="${escapeAttr(value)}"`);
  if (value === null) return startTag;
  const at = startTag.endsWith("/>") ? startTag.length - 2 : startTag.length - 1;
  return `${startTag.slice(0, at).replace(/\s+$/, "")} ${name}="${escapeAttr(value)}"${startTag.slice(at)}`;
}

/**
 * Apply text changes inside one element's source. Each old text run must appear exactly once
 * in the element's text (never inside its tags). Only the words change: the element's markup,
 * and anything the site's scripts added to the page at runtime, never reach the file.
 */
export function changeText(inner: string, changes: TextChange[]): { inner: string; failed: string[] } {
  const failed: string[] = [];
  let out = inner;
  for (const { old, new: next } of changes) {
    if (!old.trim()) {
      failed.push(`new text ${quoteShort(next.trim())} was typed where there was none; type it next to existing words`);
      continue;
    }
    const hits = matchesOutsideTags(out, textPattern(old), true);
    if (hits.length !== 1) {
      failed.push(hits.length ? `${quoteShort(old.trim())} appears ${hits.length} times in this element` : `${quoteShort(old.trim())} was not found in the source (a script may have written it)`);
      continue;
    }
    out = out.slice(0, hits[0].index) + escapeText(next.trim()) + out.slice(hits[0].index + hits[0].text.length);
  }
  return { inner: out, failed };
}

/** Apply edits to the source. Each edit must still find an element of the same tag at its offset. */
export function applyEdits(html: string, edits: SourceEdit[]): EditResult {
  const failed: EditResult["failed"] = [];
  let out = html;
  let applied = 0;
  // Last offset first, so earlier offsets stay valid.
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    const el = scanElements(out).find((e) => e.start === edit.start);
    if (!el || el.tag !== edit.tag.toLowerCase()) {
      failed.push({ edit, reason: `no <${edit.tag}> at this position any more (the file changed since the page was opened)` });
      continue;
    }
    if (edit.kind === "text") {
      if (VOID.has(el.tag) || !edit.changes?.length) {
        failed.push({ edit, reason: `<${el.tag}> has no text to edit` });
        continue;
      }
      const result = changeText(out.slice(el.openEnd, el.closeStart), edit.changes);
      for (const reason of result.failed) failed.push({ edit, reason });
      if (result.failed.length === edit.changes.length) continue;
      out = out.slice(0, el.openEnd) + result.inner + out.slice(el.closeStart);
    } else {
      if (!edit.attr || !/^[a-z][a-z0-9-]*$/i.test(edit.attr) || /^on/i.test(edit.attr)) {
        failed.push({ edit, reason: "not an attribute the editor may change" });
        continue;
      }
      out = out.slice(0, el.start) + setAttribute(out.slice(el.start, el.openEnd), edit.attr, edit.value ?? null) + out.slice(el.openEnd);
    }
    applied++;
  }
  return { html: out, applied, failed };
}
