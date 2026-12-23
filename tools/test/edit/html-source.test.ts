import { describe, expect, it } from "vitest";
import { annotate, applyEdits, changeText, scanElements, setAttribute } from "../../edit/html-source.ts";

const DOC = `<!doctype html>
<html><head><title>T &lt;x&gt;</title><style>p > a { color: red }</style></head>
<body>
  <!-- <h1>not real</h1> -->
  <header><a href="/" class="logo">Harbor &amp; Pine</a></header>
  <main>
    <h1 class="big">Your neighborhood <strong>hardware</strong> store</h1>
    <p>Open daily<br>until 7pm</p>
    <img src="/hero.svg" alt="Store front">
    <ul><li>One<li>Two</ul>
    <svg><text>Logo</text></svg>
    <script>if (a < b && c > d) { document.write("<p>x</p>") }</script>
    <button data-x='a > b'>Call us</button>
  </main>
</body></html>`;

const at = (tag: string, nth = 0) => scanElements(DOC).filter((e) => e.tag === tag)[nth];

describe("scanElements", () => {
  it("finds elements with their content ranges, skipping comments and script text", () => {
    const h1 = at("h1");
    expect(DOC.slice(h1.openEnd, h1.closeStart)).toBe("Your neighborhood <strong>hardware</strong> store");
    expect(scanElements(DOC).filter((e) => e.tag === "h1")).toHaveLength(1); // not the one in the comment
    expect(scanElements(DOC).filter((e) => e.tag === "p")).toHaveLength(1); // not the one inside the script
    expect(DOC.slice(at("img").start, at("img").end)).toBe('<img src="/hero.svg" alt="Store front">');
    expect(DOC.slice(at("button").openEnd, at("button").closeStart)).toBe("Call us"); // quoted ">" in an attribute
  });

  it("closes implicitly closed elements where their parent closes", () => {
    const [one, two] = scanElements(DOC).filter((e) => e.tag === "li");
    expect(DOC.slice(one.openEnd, one.closeStart)).toBe("One");
    expect(DOC.slice(two.openEnd, two.closeStart)).toBe("Two");
    expect(scanElements("<div><p>open")[1]).toMatchObject({ tag: "p", closeStart: 12, end: 12 });
  });

  it("survives broken markup: stray <, unclosed comments, stray end tags and unterminated tags", () => {
    expect(scanElements("<p>1 < 2 and 3 <= 4</p>").map((e) => e.tag)).toEqual(["p"]);
    expect(scanElements("<p>a</p><!-- never closed <b>x</b>").map((e) => e.tag)).toEqual(["p"]);
    expect(scanElements("</div><p>a</p>").map((e) => e.tag)).toEqual(["p"]);
    expect(scanElements('<img alt="never closed').map((e) => [e.tag, e.end])).toEqual([["img", 22]]);
    expect(scanElements("<script>if (a < b) {").map((e) => [e.tag, e.closeStart, e.end])).toEqual([["script", 20, 20]]);
  });
});

describe("annotate", () => {
  it("marks editable elements with their file and source offset, never head, script or svg contents", () => {
    const out = annotate(DOC, "index.html");
    expect(out).toContain(`<h1 data-se="index.html|${at("h1").start}" class="big">`);
    expect(out).toContain(`<img data-se="index.html|${at("img").start}" src="/hero.svg"`);
    expect(out).not.toMatch(/<(title|style|script|svg|text|head|body|html) data-se/);
  });
});

describe("applyEdits", () => {
  it("rewrites text and attributes at their source positions, in any order", () => {
    const { html, applied, failed } = applyEdits(DOC, [
      { start: at("h1").start, tag: "h1", kind: "text", changes: [{ old: "Your neighborhood ", new: "Maui's\u00a0" }, { old: "hardware", new: "friendliest" }, { old: " store", new: " hardware store" }] },
      { start: at("img").start, tag: "img", kind: "attr", attr: "src", value: "/sites/demo/edited/new-hero.jpg" },
      { start: at("a").start, tag: "a", kind: "text", changes: [{ old: "Harbor & Pine", new: "Harbor & Pine Hardware" }] },
    ]);
    expect([applied, failed]).toEqual([3, []]);
    expect(html).toContain(`<h1 class="big">Maui's <strong>friendliest</strong> hardware store</h1>`);
    expect(html).toContain(`<img src="/sites/demo/edited/new-hero.jpg" alt="Store front">`);
    expect(html).toContain(`class="logo">Harbor &amp; Pine Hardware</a>`);
    expect(html.replace(/<h1[\s\S]*?<\/h1>|<img[^>]*>|<a href[\s\S]*?<\/a>/g, "")).toBe(DOC.replace(/<h1[\s\S]*?<\/h1>|<img[^>]*>|<a href[\s\S]*?<\/a>/g, ""));
  });

  it("refuses edits whose element moved, void text edits and event-handler attributes", () => {
    const r = applyEdits(DOC, [
      { start: at("h1").start + 1, tag: "h1", kind: "text", changes: [{ old: "a", new: "b" }] },
      { start: at("img").start, tag: "img", kind: "text", changes: [{ old: "a", new: "b" }] },
      { start: at("button").start, tag: "button", kind: "attr", attr: "onclick", value: "alert(1)" },
    ]);
    expect(r.applied).toBe(0);
    expect(r.failed.map((f) => f.reason)).toEqual([
      "not an attribute the editor may change",
      "<img> has no text to edit",
      "no <h1> at this position any more (the file changed since the page was opened)",
    ]);
    expect(r.html).toBe(DOC);
    const none = applyEdits(DOC, [{ start: at("h1").start, tag: "h1", kind: "text", changes: [{ old: "A sentence that is much longer than forty characters in all", new: "x" }] }]);
    expect([none.applied, none.failed[0].reason]).toEqual([0, '"A sentence that is much longer than f..." was not found in the source (a script may have written it)']);
  });

  it("removes an attribute when the edit has no value", () => {
    const r = applyEdits('<img src="a.png" srcset="a 1x">', [{ start: 0, tag: "img", kind: "attr", attr: "srcset" }]);
    expect(r.html).toBe('<img src="a.png">');
  });
});

describe("changeText", () => {
  it("changes only the words, never markup, and says why a run could not be placed", () => {
    const inner = 'Call <a href="tel:555">555</a> or 555 today. <span class="call">Call</span>';
    expect(changeText(inner, [{ old: "today.", new: "now." }])).toEqual({ inner: inner.replace("today.", "now."), failed: [] });
    expect(changeText(inner, [{ old: "555", new: "1" }, { old: "Missing", new: "x" }, { old: " ", new: "typed" }]).failed).toEqual([
      '"555" appears 2 times in this element',
      '"Missing" was not found in the source (a script may have written it)',
      'new text "typed" was typed where there was none; type it next to existing words',
    ]);
    expect(changeText(inner, [{ old: "call", new: "x" }]).failed).toHaveLength(1); // the class name is not text
  });
});

describe("setAttribute", () => {
  it("sets, replaces and removes attributes", () => {
    expect(setAttribute('<img src="a.png" srcset="a 1x" alt="x">', "src", "b.png")).toBe('<img src="b.png" srcset="a 1x" alt="x">');
    expect(setAttribute('<img src="a.png" srcset="a 1x">', "srcset", null)).toBe('<img src="a.png">');
    expect(setAttribute("<img src=a.png />", "alt", 'say "hi"')).toBe('<img src=a.png alt="say &quot;hi&quot;"/>');
    expect(setAttribute("<img src=a.png>", "srcset", null)).toBe("<img src=a.png>");
  });

});
