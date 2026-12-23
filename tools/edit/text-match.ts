// Finding text the browser shows in the source it came from. The same words
// can be spread over lines, joined with {" "} in JSX, or written with
// entities (&amp;, &apos;, &nbsp;), so the search allows those variations.

const CHAR_VARIANTS: Record<string, string> = {
  "&": "(?:&|&amp;|&#38;)",
  "'": "(?:'|&apos;|&#39;|\\u2019|\\{\"'\"\\})",
  "\u2019": "(?:\\u2019|'|&apos;|&#39;|&rsquo;|&#8217;)",
  '"': '(?:"|&quot;|&#34;)',
  "<": "(?:<|&lt;|&#60;)",
  ">": "(?:>|&gt;|&#62;)",
  "\u00a9": "(?:\\u00a9|&copy;|&#169;)",
  "\u2014": "(?:\\u2014|&mdash;|&#8212;)",
  "\u2013": "(?:\\u2013|&ndash;|&#8211;)",
};

/** A pattern for text as written in source: any whitespace may be any whitespace, &nbsp; or JSX's {" "}. */
export function textPattern(text: string): RegExp {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const word = (w: string): string => [...w].map((c) => CHAR_VARIANTS[c] ?? c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("");
  return new RegExp(words.map(word).join(`(?:\\s|&nbsp;|&#160;|\\{"\\s*"\\})+`), "g");
}

/** Text typed in the browser, ready for HTML or JSX text: the browser's non-breaking spaces become spaces. */
export function escapeText(text: string, jsx = false): string {
  const out = text.replace(/\u00a0/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return jsx ? out.replace(/\{/g, "&#123;").replace(/\}/g, "&#125;") : out;
}

/** Text typed in the browser, ready to sit inside a quoted string. */
export function escapeQuoted(text: string, quote: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\\/g, "\\\\").replace(new RegExp(quote, "g"), `\\${quote}`).replace(/\n/g, " ");
}

export interface Match {
  index: number;
  text: string;
}

/** Every match of the pattern, skipping any that touch a tag in HTML (so "strong" never matches <strong>). */
export function matchesOutsideTags(source: string, pattern: RegExp, html: boolean): Match[] {
  const masked = html ? source.replace(/<[^>]*>/g, (t) => "\u0000".repeat(t.length)) : source;
  return [...masked.matchAll(pattern)].map((m) => ({ index: m.index!, text: source.slice(m.index!, m.index! + m[0].length) }));
}
