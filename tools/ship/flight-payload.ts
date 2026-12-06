// Next.js client navigation renders pages from RSC ("flight") payloads, the
// .txt files next to each page in out/. If only the HTML were rewritten, the
// first visit would get responsive images and every later in-app navigation
// would fetch the full originals. This adds the same props to plain <img>
// elements and to image preload hints in those payloads.
//
// Format: one row per line, "<id>:<tag?><json>", except text rows
// "<id>:T<hex byte length>,<text>" whose text may contain newlines. Rows are
// parsed with JSON.parse and written back with JSON.stringify; if any row we
// need to touch does not parse, the payload is returned unchanged.

export interface FlightImage {
  srcSet?: string;
  sizes?: string;
  width?: number;
  height?: number;
  lazy?: boolean;
  priority?: boolean;
}

interface Row {
  head: string; // "<id>:<tag>"
  body: string; // JSON text, or raw text for T rows
  raw: boolean; // T row: never touched
}

export function parseRows(text: string): Row[] | null {
  const bytes = Buffer.from(text, "utf8");
  const rows: Row[] = [];
  let i = 0;
  while (i < bytes.length) {
    const colon = bytes.indexOf(0x3a, i); // ":"
    if (colon === -1) return null;
    const id = bytes.subarray(i, colon).toString("utf8");
    if (!/^[0-9a-f]*$/.test(id)) return null;
    let j = colon + 1;
    while (j < bytes.length && bytes[j] >= 0x41 && bytes[j] <= 0x5a) j++; // tag letters A-Z
    const tag = bytes.subarray(colon + 1, j).toString("utf8");
    if (tag === "T") {
      const comma = bytes.indexOf(0x2c, j);
      if (comma === -1) return null;
      const len = parseInt(bytes.subarray(j, comma).toString("utf8"), 16);
      if (!Number.isFinite(len)) return null;
      rows.push({ head: `${id}:T${bytes.subarray(j, comma).toString("utf8")},`, body: bytes.subarray(comma + 1, comma + 1 + len).toString("utf8"), raw: true });
      i = comma + 1 + len;
      continue;
    }
    const nl = bytes.indexOf(0x0a, j);
    const end = nl === -1 ? bytes.length : nl;
    rows.push({ head: `${id}:${tag}`, body: bytes.subarray(j, end).toString("utf8"), raw: false });
    i = end + 1;
  }
  return rows;
}

const serialize = (rows: Row[], trailingNewline: boolean): string =>
  rows.map((r) => r.head + r.body + (r.raw ? "" : "\n")).join("").replace(/\n$/, trailingNewline ? "\n" : "");

/** Add props to every ["$","img",key,{src}] element whose src `lookup` knows. Returns how many changed. */
function patchTree(node: unknown, lookup: (src: string) => FlightImage | undefined): number {
  if (!Array.isArray(node)) {
    if (node && typeof node === "object") return Object.values(node).reduce<number>((n, v) => n + patchTree(v, lookup), 0);
    return 0;
  }
  let n = 0;
  const props = node[3] as Record<string, unknown> | undefined;
  if (node[0] === "$" && node[1] === "img" && props && typeof props === "object" && typeof props.src === "string") {
    const e = lookup(props.src);
    if (e) {
      const before = Object.keys(props).length;
      const set = (k: string, v: unknown): void => { if (v !== undefined && !(k in props)) props[k] = v; };
      set("srcSet", e.srcSet);
      if (!("srcSet" in props) || props.srcSet === e.srcSet) set("sizes", e.sizes);
      if (!("width" in props) && !("height" in props)) { set("width", e.width); set("height", e.height); }
      if (e.priority) set("fetchPriority", "high");
      else if (e.lazy) set("loading", "lazy");
      set("decoding", "async");
      if (Object.keys(props).length !== before) n++;
    }
  }
  for (const child of node) n += patchTree(child, lookup);
  return n;
}

export function rewriteFlight(text: string, lookup: (src: string) => FlightImage | undefined): { text: string; changed: number } {
  const rows = parseRows(text);
  if (!rows) return { text, changed: 0 };
  let changed = 0;
  for (const row of rows) {
    if (row.raw || !/^[[{"]/.test(row.body)) continue;
    let value: unknown;
    try {
      value = JSON.parse(row.body);
    } catch {
      return { text, changed: 0 };
    }
    let n = 0;
    if (row.head.endsWith(":HL") && Array.isArray(value) && value[1] === "image" && typeof value[0] === "string") {
      const e = lookup(value[0]);
      const opts = (value[2] ?? {}) as Record<string, unknown>;
      if (e?.srcSet && !("imageSrcSet" in opts)) {
        value[2] = { ...opts, imageSrcSet: e.srcSet, ...(e.sizes ? { imageSizes: e.sizes } : {}) };
        n = 1;
      }
    } else {
      n = patchTree(value, lookup);
    }
    if (n) {
      row.body = JSON.stringify(value);
      changed += n;
    }
  }
  return changed ? { text: serialize(rows, text.endsWith("\n")), changed } : { text, changed: 0 };
}
