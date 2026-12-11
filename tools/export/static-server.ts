// Dependency-free static file server used by preview, dev:html, mirror-serve
// and ship. Like a real host, it applies the _headers and _redirects files
// that `npm run ship` writes, so a local audit sees production behavior.
// With liveReload, every HTML page reloads itself when a file under the
// first root changes (Hugo's `hugo server`).

import { watch } from "node:fs";
import { createServer, type ServerResponse, type Server } from "node:http";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, normalize } from "node:path";
import { ADDED_EXTENSION } from "../mirror/mirror-paths.ts";
import { headerPatternMatches, parseHeadersFile, parseRedirectsFile } from "../ship/hosting-config.ts";
import { inlinePartials } from "./html-assets.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".mp4": "video/mp4", ".webm": "video/webm",
  ".wasm": "application/wasm",
};

export interface ServerOptions {
  roots: string[]; // absolute folders, searched in order
  port: number;
  includes?: boolean; // resolve <!-- include partials/... --> in HTML from the first root
  /** Last chance before a 404 (mirror --fill). Gets the query too: JSONP requests are answered live. */
  onMissing?: (path: string, search: string) => Promise<Buffer | { body: Buffer; type: string } | null>;
  liveReload?: boolean;
  /** Replace this placeholder in text responses with the server's own origin (the mirror's CDN references). */
  originToken?: string;
}

const RELOAD_SCRIPT = `<script>new EventSource("/__reload").onmessage = () => location.reload();</script>`;

/** Insert the live-reload script before </body>, or at the end if there is none. */
export function injectReload(html: string): string {
  const i = html.toLowerCase().lastIndexOf("</body>");
  return i === -1 ? html + RELOAD_SCRIPT : html.slice(0, i) + RELOAD_SCRIPT + html.slice(i);
}

async function find(roots: string[], path: string): Promise<string | null> {
  for (const root of roots) {
    let file = join(root, path);
    if (!file.startsWith(root)) return null;
    const info = await stat(file).catch(() => null);
    if (info?.isDirectory()) file = join(file, "index.html");
    if (await stat(file).catch(() => null)) return file;
    // The mirror stores extensionless files (/wss/fonts) as fonts.__file.css.
    const base = basename(path);
    if (base && !extname(base)) {
      const twin = (await readdir(dirname(join(root, path))).catch(() => [] as string[])).find((n) => n.startsWith(`${base}${ADDED_EXTENSION}`));
      if (twin) return join(dirname(join(root, path)), twin);
    }
  }
  return null;
}

const TEXT_FILE = /\.(html?|css|m?js|json|txt|xml|svg|webmanifest|map)$/i;

/** A "Range: bytes=a-b" header as an inclusive [start, end] within size, or null if absent or unusable. */
export function parseRange(header: string | undefined, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!m || (m[1] === "" && m[2] === "") || size === 0) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    start = Math.max(0, size - Number(m[2])); // last N bytes
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? [start, end] : null;
}

export function startStaticServer({ roots, port, includes = false, onMissing, liveReload = false, originToken }: ServerOptions): Promise<Server> {
  const clients = new Set<ServerResponse>();
  if (liveReload) {
    let timer: NodeJS.Timeout | undefined;
    watch(roots[0], { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => clients.forEach((c) => c.write("data: reload\n\n")), 80);
    });
  }
  // Read per request so edits to _headers/_redirects apply without a restart.
  const hostFile = (name: string): Promise<string> => readFile(join(roots[0], name), "utf8").catch(() => "");

  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname));
    if (liveReload && path === "/__reload") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(": connected\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    const redirect = parseRedirectsFile(await hostFile("_redirects")).find((r) => r.from === path);
    if (redirect) {
      res.writeHead(redirect.status, { location: redirect.to });
      res.end();
      return;
    }
    for (const rule of parseHeadersFile(await hostFile("_headers"))) {
      if (headerPatternMatches(rule.pattern, path)) for (const [k, v] of rule.headers) res.setHeader(k, v);
    }
    const file = await find(roots, path);
    if (file) {
      const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
      // Video and audio are fetched in byte ranges; answer them like a real host does.
      const range = !TEXT_FILE.test(file) && req.headers.range ? parseRange(req.headers.range, (await stat(file)).size) : null;
      if (range) {
        const body = await readFile(file);
        res.writeHead(206, { "content-type": type, "accept-ranges": "bytes", "content-range": `bytes ${range[0]}-${range[1]}/${body.length}`, "content-length": range[1] - range[0] + 1 });
        res.end(body.subarray(range[0], range[1] + 1));
        return;
      }
      res.writeHead(200, { "content-type": type, ...(TEXT_FILE.test(file) ? {} : { "accept-ranges": "bytes" }) });
      if (file.endsWith(".html") && (includes || liveReload)) {
        let html = await readFile(file, "utf8");
        if (includes) html = await inlinePartials(html, (p) => readFile(join(roots[0], p), "utf8").catch(() => `<!-- missing ${p} -->`));
        res.end(liveReload ? injectReload(html) : html);
      } else {
        const body = await readFile(file);
        if (originToken && TEXT_FILE.test(file) && body.includes(originToken)) res.end(body.toString("utf8").split(originToken).join(`http://${req.headers.host ?? "localhost"}`));
        else res.end(body);
      }
      return;
    }
    const filled = onMissing ? await onMissing(path, new URL(req.url ?? "/", "http://localhost").search) : null;
    if (filled) {
      const typed = Buffer.isBuffer(filled) ? { body: filled, type: TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" } : filled;
      res.writeHead(200, { "content-type": typed.type });
      res.end(typed.body);
      return;
    }
    const notFound = await find(roots, "/404.html");
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(notFound ? await readFile(notFound) : "Not found");
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
