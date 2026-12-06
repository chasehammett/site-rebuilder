// Content-hashed file names and a conservative CSS minifier for the
// plain-HTML export, so CSS and JS can be cached forever (Hugo's
// resources.Fingerprint and minify).

import { createHash } from "node:crypto";

/** "css/site.css" + content -> "assets/site.3f2a1c9b.css" */
export function fingerprintPath(path: string, content: string | Buffer): string {
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 8);
  const file = path.split("/").pop() ?? path;
  const dot = file.lastIndexOf(".");
  return `assets/${dot > 0 ? `${file.slice(0, dot)}.${hash}${file.slice(dot)}` : `${file}.${hash}`}`;
}

/** Replace references to renamed files in HTML/CSS/JS, whether written as "/css/a.css", "css/a.css" or "./css/a.css". */
export function rewriteRefs(text: string, renames: Map<string, string>): string {
  let out = text;
  for (const [from, to] of renames) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(["'(=\\s])(?:\\.\\/|\\/)?${escaped}(?=["')\\s?#])`, "g"), `$1/${to}`);
  }
  return out;
}

/**
 * Remove comments and collapse whitespace. Deliberately conservative: never
 * touches strings or url(...), and keeps spaces around ":" (a :hover and
 * a:hover mean different things) and inside values like calc(a + b).
 */
export function minifyCss(css: string): string {
  let out = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === "\\" ? 2 : 1;
      out += css.slice(i, j + 1);
      i = j;
      continue;
    }
    if (/\s/.test(c)) {
      while (i + 1 < css.length && /\s/.test(css[i + 1])) i++;
      const prev = out[out.length - 1];
      const next = css[i + 1];
      if (!prev || "{};,>".includes(prev) || (next && "{};,>".includes(next))) continue;
      out += " ";
      continue;
    }
    out += c;
  }
  return out.replace(/;}/g, "}").trim();
}
