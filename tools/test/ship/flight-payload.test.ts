import { describe, expect, it } from "vitest";
import { parseRows, rewriteFlight } from "../../ship/flight-payload.ts";

// Shape copied from a real Next 16 static export payload.
const text = "é émoji 🌺\nline two: [1,2]\n";
const tRow = `5:T${Buffer.byteLength(text).toString(16)},${text}`;
const payload = [
  `1:"$Sreact.fragment"`,
  `9:I[5500,["$2","$8"],"Image"]`,
  `:HL["/_next/static/chunks/a.css","style"]`,
  `:HL["/sites/a/aisle.png","image"]`,
  `:HL["/sites/a/other.png","image",{"fetchPriority":"high"}]`,
  `${tRow}7:[["$","main",null,{"children":[["$","$L9",null,{"src":"/sites/a/hero.png","priority":true}],["$","img",null,{"src":"/sites/a/aisle.png","alt":"Aisle"}],["$","img",null,{"src":"/sites/a/kept.png","width":10,"srcSet":"mine.webp 1x"}]]}]]`,
  ``,
].join("\n");

const lookup = (src: string) => {
  if (src === "/sites/a/aisle.png") return { srcSet: "/_img/aisle-359.webp 359w", sizes: "46vw", width: 2400, height: 1600, lazy: true };
  if (src === "/sites/a/other.png") return { srcSet: "/_img/other-359.webp 359w" };
  if (src === "/sites/a/kept.png") return { srcSet: "/_img/kept.webp 1w", sizes: "1px", width: 2, height: 2, priority: true };
  return undefined;
};

describe("parseRows", () => {
  it("reads text rows by byte length, even with newlines and multi-byte characters", () => {
    const rows = parseRows(payload)!;
    expect(rows.find((r) => r.raw)?.body).toBe(text);
    expect(rows.at(-1)?.head).toBe("7:");
  });

  it("rejects input that is not a payload", () => {
    expect(parseRows("<html>")).toBeNull();
    expect(parseRows("zz:[1]")).toBeNull();
    expect(parseRows("5:T10")).toBeNull();
    expect(parseRows("5:Tzz,abc")).toBeNull();
  });
});

describe("rewriteFlight", () => {
  it("adds props to plain <img> elements and srcset to image preload hints, leaving everything else byte-identical", () => {
    const out = rewriteFlight(payload, lookup);
    expect(out.changed).toBe(4);
    expect(out.text).toContain(`:HL["/sites/a/aisle.png","image",{"imageSrcSet":"/_img/aisle-359.webp 359w","imageSizes":"46vw"}]`);
    expect(out.text).toContain(`:HL["/sites/a/other.png","image",{"fetchPriority":"high","imageSrcSet":"/_img/other-359.webp 359w"}]`);
    expect(out.text).toContain(`["$","img",null,{"src":"/sites/a/aisle.png","alt":"Aisle","srcSet":"/_img/aisle-359.webp 359w","sizes":"46vw","width":2400,"height":1600,"loading":"lazy","decoding":"async"}]`);
    // Author's srcSet and width win; only missing hints are added.
    expect(out.text).toContain(`{"src":"/sites/a/kept.png","width":10,"srcSet":"mine.webp 1x","fetchPriority":"high","decoding":"async"}`);
    // next/image (a client component) is not a plain img and is left alone.
    expect(out.text).toContain(`["$","$L9",null,{"src":"/sites/a/hero.png","priority":true}]`);
    expect(out.text).toContain(tRow);
    expect(out.text.startsWith(`1:"$Sreact.fragment"\n9:I[5500`)).toBe(true);
    expect(out.text.endsWith("]\n")).toBe(true);
  });

  it("returns the input unchanged when nothing matches, when it is not a payload, or when a row does not parse", () => {
    expect(rewriteFlight(payload, () => undefined)).toEqual({ text: payload, changed: 0 });
    expect(rewriteFlight("<html>", lookup)).toEqual({ text: "<html>", changed: 0 });
    const broken = `7:["$","img",null,{"src":"/sites/a/aisle.png"}]\n8:[oops`;
    expect(rewriteFlight(broken, lookup)).toEqual({ text: broken, changed: 0 });
  });

  it("keeps a missing trailing newline missing and skips already-responsive hints", () => {
    const out = rewriteFlight(`:HL["/sites/a/aisle.png","image"]`, lookup);
    expect(out.text).toBe(`:HL["/sites/a/aisle.png","image",{"imageSrcSet":"/_img/aisle-359.webp 359w","imageSizes":"46vw"}]`);
    const done = `:HL["/sites/a/aisle.png","image",{"imageSrcSet":"x 1w"}]`;
    expect(rewriteFlight(done, lookup).changed).toBe(0);
    expect(rewriteFlight(`:HL["/sites/a/aisle.png","style"]`, lookup).changed).toBe(0);
  });
});
