// Dependency-free static file server used by preview, dev:html, mirror-serve
// and ship. Like a real host, it applies the _headers and _redirects files
// that `npm run ship` writes, so a local audit sees production behavior.
// With liveReload, every HTML page reloads itself when a file under the
// first root changes (Hugo's `hugo server`).

import { watch } from "node:fs";
import { createServer, type ServerResponse, type Server } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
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
  onMissing?: (path: string) => Promise<Buffer | null>; // last chance before a 404 (mirror --fill)
  liveReload?: boolean;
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
  }
  return null;
}

export function startStaticServer({ roots, port, includes = false, onMissing, liveReload = false }: ServerOptions): Promise<Server> {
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
      res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
      if (file.endsWith(".html") && (includes || liveReload)) {
        let html = await readFile(file, "utf8");
        if (includes) html = await inlinePartials(html, (p) => readFile(join(roots[0], p), "utf8").catch(() => `<!-- missing ${p} -->`));
        res.end(liveReload ? injectReload(html) : html);
      } else {
        res.end(await readFile(file));
      }
      return;
    }
    const filled = onMissing ? await onMissing(path) : null;
    if (filled) {
      res.writeHead(200, { "content-type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" });
      res.end(filled);
      return;
    }
    const notFound = await find(roots, "/404.html");
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(notFound ? await readFile(notFound) : "Not found");
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
