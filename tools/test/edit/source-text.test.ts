import { describe, expect, it } from "vitest";
import { replaceSrc, replaceText } from "../../edit/source-text.ts";
import { escapeQuoted, matchesOutsideTags, textPattern } from "../../edit/text-match.ts";

const hero = {
  path: "src/components/sections/Hero.tsx",
  content: `export function Hero() {
  return (
    <section>
      <h1>
        Your neighborhood{" "}
        <strong>hardware</strong> store
      </h1>
      <p>Harbor &amp; Pine has served the coast since 1984. We&apos;re open daily.</p>
      <img src="/sites/harbor/hero.svg" alt="Store" />
      <Button label="Call us today" />
    </section>
  );
}`,
};
const footer = { path: "src/components/sections/Footer.tsx", content: `<footer><p>Open daily</p><img src="/sites/harbor/logo.svg" /></footer>` };

describe("textPattern", () => {
  it("matches text across line breaks, {\" \"} and entities", () => {
    expect(hero.content.match(textPattern("Harbor & Pine has served the coast since 1984. We're open daily."))).toHaveLength(1);
    expect("Your neighborhood{\" \"}\n        <strong>".match(textPattern("Your neighborhood"))).toHaveLength(1);
  });
});

describe("replaceText", () => {
  it("replaces the one matching text, escaped for JSX", () => {
    const r = replaceText([hero, footer], "Harbor & Pine has served the coast since 1984. We're open daily.", "Harbor & Pine: serving Maui since 1984 {and counting} <3");
    expect(r).toMatchObject({ ok: true, path: hero.path });
    if (r.ok) expect(r.content).toContain("<p>Harbor &amp; Pine: serving Maui since 1984 &#123;and counting&#125; &lt;3</p>");
  });

  it("escapes for a quoted string instead when the text is a prop", () => {
    const r = replaceText([hero], "Call us today", 'Call "now"');
    if (r.ok) expect(r.content).toContain('label="Call \\"now\\""');
    expect(r.ok).toBe(true);
  });

  it("refuses when the text is missing, repeated or empty", () => {
    expect(replaceText([hero], "Not on the page", "x")).toEqual({ ok: false, reason: '"Not on the page" was not found in src/ (it may come from data or be built in code)' });
    expect(replaceText([hero, footer], "Open daily", "x").ok).toBe(true); // case matters: the hero has "open daily."
    expect(replaceText([hero, { path: "b.tsx", content: "<p>We're open daily.</p>" }], "We're open daily.", "x")).toMatchObject({ ok: false, reason: expect.stringContaining("appears 2 times (src/components/sections/Hero.tsx, b.tsx)") });
    expect(replaceText([hero], "  ", "x").ok).toBe(false);
  });
});

describe("replaceSrc", () => {
  it("replaces an image path in a quoted attribute", () => {
    const r = replaceSrc([hero, footer], "/sites/harbor/hero.svg", "/edited/abc-new.jpg");
    expect(r).toMatchObject({ ok: true, path: hero.path });
    if (r.ok) expect(r.content).toContain('<img src="/edited/abc-new.jpg" alt="Store" />');
    expect(replaceSrc([hero], "/sites/harbor/missing.png", "x").ok).toBe(false);
    expect(replaceSrc([hero], "", "x").ok).toBe(false);
  });
});

describe("text-match helpers", () => {
  it("escapes backslashes, quotes and newlines in strings", () => {
    expect(escapeQuoted("a\\b 'c'\nd\u00a0e", "'")).toBe("a\\\\b \\'c\\' d e");
  });

  it("matches &nbsp; and named entities, and skips matches inside tags in HTML", () => {
    expect("Tools&nbsp;&amp;&nbsp;paint &copy; 2026".match(textPattern("Tools\u00a0&\u00a0paint \u00a9 2026"))).toHaveLength(1);
    expect(matchesOutsideTags('<strong class="strong">strong</strong>', textPattern("strong"), true)).toEqual([{ index: 23, text: "strong" }]);
    expect(matchesOutsideTags('<b class="b">b</b>', textPattern("b"), false)).toHaveLength(4);
  });
});
