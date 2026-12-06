import { describe, expect, it } from "vitest";
import { fingerprintPath, minifyCss, rewriteRefs } from "../../export/fingerprint.ts";

describe("fingerprintPath", () => {
  it("adds a content hash and moves the file under assets/", () => {
    expect(fingerprintPath("css/site.css", "a{}")).toMatch(/^assets\/site\.[0-9a-f]{8}\.css$/);
    expect(fingerprintPath("css/site.css", "a{}")).not.toBe(fingerprintPath("css/site.css", "b{}"));
    expect(fingerprintPath("LICENSE", "x")).toMatch(/^assets\/LICENSE\.[0-9a-f]{8}$/);
  });
});

describe("rewriteRefs", () => {
  it("rewrites absolute, relative and ./ references but not look-alikes", () => {
    const renames = new Map([["css/site.css", "assets/site.1234abcd.css"]]);
    const html = `<link href="/css/site.css"><link href='css/site.css?v=1'><link href="./css/site.css"><a href="/css/site.css.bak">`;
    expect(rewriteRefs(html, renames)).toBe(`<link href="/assets/site.1234abcd.css"><link href='/assets/site.1234abcd.css?v=1'><link href="/assets/site.1234abcd.css"><a href="/css/site.css.bak">`);
  });
});

describe("minifyCss", () => {
  it("drops comments and whitespace but keeps meaning", () => {
    const css = `/* header */\n.a  >  .b ,\n.c {\n  color : red ;\n  width: calc(100% - 10px);\n}\n@media (min-width: 800px) and (max-width: 900px) { .d :hover { content: "a  /* b */  c"; } }\n`;
    expect(minifyCss(css)).toBe(`.a>.b,.c{color : red;width: calc(100% - 10px)}@media (min-width: 800px) and (max-width: 900px){.d :hover{content: "a  /* b */  c"}}`);
  });

  it("handles escaped quotes and an unterminated comment", () => {
    expect(minifyCss(`a{content:"x\\"y"} /* open`)).toBe(`a{content:"x\\"y"}`);
  });
});
