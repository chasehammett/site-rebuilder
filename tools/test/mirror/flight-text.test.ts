import { describe, expect, it } from "vitest";
import { isFlightPayload, rewriteFlightChunks, rewriteHtmlWithFlight } from "../../mirror/flight-text.ts";

const swap = (s: string): string => s.replaceAll("https://cdn.x.com", "__O__/_ext/cdn.x.com");
const text = "<link href=\"https://cdn.x.com/a.css\"> é 🌺\nline";
const tRow = `5:T${Buffer.byteLength(text).toString(16)},${text}`;
const stream = `0:["$","link",null,{"href":"https://cdn.x.com/b.css"}]\n:HL["https://cdn.x.com/c.css","style"]\n${tRow}6:{"u":"https://cdn.x.com/d.js"}\n`;

describe("rewriteFlightChunks", () => {
  it("rewrites ordinary rows and leaves text rows byte-for-byte", () => {
    const [out] = rewriteFlightChunks([stream], swap);
    expect(out).toBe(`0:["$","link",null,{"href":"__O__/_ext/cdn.x.com/b.css"}]\n:HL["__O__/_ext/cdn.x.com/c.css","style"]\n${tRow}6:{"u":"__O__/_ext/cdn.x.com/d.js"}\n`);
  });

  it("tracks text rows across chunk boundaries, wherever the stream is split", () => {
    const whole = rewriteFlightChunks([stream], swap)[0];
    // Split inside a URL, inside a row header, inside the text row and its length, and near the end.
    for (const at of [3, 70, stream.indexOf(":T") + 1, stream.indexOf(":T") + 3, stream.indexOf(",<link"), stream.indexOf(" é"), stream.length - 5]) {
      const parts = rewriteFlightChunks([stream.slice(0, at), stream.slice(at)], swap);
      expect(parts).toHaveLength(2);
      expect(parts.join("")).toBe(whole);
    }
  });

  it("handles an empty text row and a stream with no newline at the end", () => {
    expect(rewriteFlightChunks(["1:T0,2:\"https://cdn.x.com\""], swap)).toEqual(["1:T0,2:\"__O__/_ext/cdn.x.com\""]);
  });
});

describe("rewriteHtmlWithFlight", () => {
  it("rewrites Next.js and vinext inline chunks in place and the rest of the page as usual", () => {
    const half = Math.floor(stream.length / 2);
    const html = `<link href="https://cdn.x.com/z.css"><script>self.__next_f.push([1,${JSON.stringify(stream.slice(0, half))}])</script><script>self.__next_f.push([1,${JSON.stringify(stream.slice(half))}])</script><script>x.rsc.push(${JSON.stringify("7:[\"https://cdn.x.com/e.js\"]\n")})</script>`;
    const out = rewriteHtmlWithFlight(html, swap);
    expect(out.startsWith(`<link href="__O__/_ext/cdn.x.com/z.css">`)).toBe(true);
    const literals = [...out.matchAll(/push\(\[?1?,?("(?:\\.|[^"\\])*")/g)].map((m) => JSON.parse(m[1]) as string);
    expect(literals.slice(0, 2).join("")).toBe(rewriteFlightChunks([stream], swap)[0]);
    expect(literals[2]).toBe(`7:["__O__/_ext/cdn.x.com/e.js"]\n`);
  });

  it("falls back to a plain rewrite when there are no chunks", () => {
    expect(rewriteHtmlWithFlight(`<a href="https://cdn.x.com/a">`, swap)).toBe(`<a href="__O__/_ext/cdn.x.com/a">`);
  });
});

describe("isFlightPayload", () => {
  it("recognises payloads", () => {
    expect(isFlightPayload('0:["$"]\n')).toBe(true);
    expect(isFlightPayload(":HL[\"a\"]")).toBe(true);
    expect(isFlightPayload("User-agent: *")).toBe(false);
  });
});
