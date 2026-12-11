// Rewriting URLs inside React Server Components ("flight") streams without
// corrupting them. Text rows are written "<id>:T<hex byte length>,<text>", so
// changing a URL inside one makes React read past its end and the page fails
// ("Connection closed", React error #412). Everything outside text rows is
// line-based JSON and safe to rewrite. Text rows keep their original bytes.
//
// Streams appear inline in HTML as string literals pushed by bootstrap
// scripts (Next.js: self.__next_f.push([1,"..."]); vinext: .rsc.push("...")),
// split at arbitrary points, and as .txt payloads for in-app navigation.

/**
 * Rewrite the stream spread over `chunks` (in order), leaving text rows
 * byte-for-byte. Chunk count and order are kept. An ordinary row cut by a chunk
 * boundary is carried into the next chunk and rewritten whole, so a URL split
 * across chunks is still found (the chunks are only ever concatenated).
 */
export function rewriteFlightChunks(chunks: string[], rewrite: (s: string) => string): string[] {
  let state: "start" | "head" | "tlen" | "text" | "row" = "start";
  let head = "";
  let lenHex = "";
  let remaining = 0; // bytes left in the current text row
  let carry = ""; // unfinished ordinary row from the previous chunk
  return chunks.map((chunk, k) => {
    const bytes = Buffer.from(chunk, "utf8");
    let out = "";
    let pending = carry;
    carry = "";
    const flush = (): void => {
      out += rewrite(pending);
      pending = "";
    };
    let i = 0;
    while (i < bytes.length) {
      if (state === "text") {
        const take = Math.min(remaining, bytes.length - i);
        flush();
        out += bytes.subarray(i, i + take).toString("utf8");
        remaining -= take;
        i += take;
        if (remaining === 0) state = "start";
        continue;
      }
      if (state === "tlen") {
        const c = String.fromCharCode(bytes[i++]);
        out += c;
        if (c === ",") {
          remaining = parseInt(lenHex, 16) || 0;
          state = remaining > 0 ? "text" : "start";
          head = "";
        } else lenHex += c;
        continue;
      }
      if (state === "start" || state === "head") {
        const c = String.fromCharCode(bytes[i++]);
        head += c;
        pending += c;
        state = "head";
        if (/^[0-9a-f]*:T$/.test(head)) {
          flush();
          state = "tlen";
          lenHex = "";
        } else if (!/^[0-9a-f]*(:[A-Z]*)?$/.test(head)) {
          state = "row";
          head = "";
        }
        continue;
      }
      // Ordinary row: everything up to and including the newline.
      const nl = bytes.indexOf(0x0a, i);
      const end = nl === -1 ? bytes.length : nl + 1;
      pending += bytes.subarray(i, end).toString("utf8");
      i = end;
      if (nl !== -1) {
        flush();
        state = "start";
        head = "";
      }
    }
    if (k < chunks.length - 1 && (state === "row" || state === "head")) carry = pending; // finish this row in the next chunk
    else flush();
    return out;
  });
}

const PUSHES = [
  /(self\.__next_f\.push\(\[1,)("(?:\\.|[^"\\])*")(\]\))/g, // Next.js app router
  /(\.rsc\.push\()("(?:\\.|[^"\\])*")(\))/g, // vinext
];

/**
 * Rewrite an HTML page: inline flight chunks with rewriteFlightChunks, the rest
 * with `rewrite` as usual. Pages without flight chunks are simply rewritten.
 */
export function rewriteHtmlWithFlight(html: string, rewrite: (s: string) => string): string {
  const found: { start: number; end: number; prefix: string; literal: string; suffix: string }[] = [];
  for (const re of PUSHES) for (const m of html.matchAll(re)) found.push({ start: m.index!, end: m.index! + m[0].length, prefix: m[1], literal: m[2], suffix: m[3] });
  if (!found.length) return rewrite(html);
  found.sort((a, b) => a.start - b.start);
  let decoded: string[];
  try {
    decoded = found.map((f) => JSON.parse(f.literal) as string);
  } catch {
    return rewrite(html); // not plain JSON string literals: leave the stream to the ordinary rewrite
  }
  const chunks = rewriteFlightChunks(decoded, rewrite);
  let out = "";
  let at = 0;
  found.forEach((f, k) => {
    out += rewrite(html.slice(at, f.start)) + f.prefix + JSON.stringify(chunks[k]) + f.suffix;
    at = f.end;
  });
  return out + rewrite(html.slice(at));
}

/** Does a .txt file look like a flight payload (starts with a row header)? */
export const isFlightPayload = (text: string): boolean => /^[0-9a-f]*:[A-Z]*[[{"$T0-9a-z]/.test(text);
