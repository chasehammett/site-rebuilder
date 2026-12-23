// `npm run edit`: open the rebuild in a browser, click text to change it,
// click an image to replace it, and Save writes the change into the source
// files. Two targets:
//   html  serves the plain-HTML target with every element tagged with the
//         file and offset it came from, so a save edits exactly that spot.
//   next  sits in front of `next dev` and writes text changes into src/
//         wherever the old text appears exactly once.
// The server listens on 127.0.0.1 only and refuses requests from other
// origins, because it writes files.

import { createHash } from "node:crypto";
import { request as httpRequest, createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { startStaticServer } from "../export/static-server.ts";
import { annotate, applyEdits, type SourceEdit } from "./html-source.ts";
import { replaceSrc, replaceText, type SourceFile } from "./source-text.ts";

const CLIENT = new URL("./editor-client.js", import.meta.url);
const MAX_UPLOAD = 25 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/avif": ".avif", "image/gif": ".gif", "image/svg+xml": ".svg" };

export interface SaveReport {
  applied: number;
  failed: string[];
  files: string[];
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        fail(new Error(`upload is over ${limit / 1024 / 1024} MB`));
        req.destroy();
      } else parts.push(c);
    });
    req.on("end", () => ok(Buffer.concat(parts)));
    req.on("error", fail);
  });
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

/** A file name safe to store: lower case letters, digits, dots and dashes. */
export function safeName(name: string, type: string): string {
  const ext = IMAGE_TYPES[type] ?? "";
  const stem = name.replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "image";
  return stem + ext;
}

/** True if a write request comes from the editor's own page (not another site the browser has open). */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  return typeof origin === "string" && origin === `http://${req.headers.host}`;
}

interface ApiOptions {
  save: (body: unknown) => Promise<SaveReport>;
  uploadDir: string; // where replacement images are written
  uploadUrl: string; // the URL path that folder is served at
}

/** The editor's own routes. Returns true if it answered. */
async function handleApi(req: IncomingMessage, res: ServerResponse, path: string, opts: ApiOptions): Promise<boolean> {
  if (!path.startsWith("/__edit/")) return false;
  if (path === "/__edit/editor.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end(await readFile(CLIENT));
    return true;
  }
  if (req.method !== "POST" || !sameOrigin(req)) {
    json(res, 403, { error: "the editor only accepts saves from its own page" });
    return true;
  }
  try {
    if (path === "/__edit/save") {
      json(res, 200, await opts.save(JSON.parse((await readBody(req, MAX_UPLOAD)).toString("utf8"))));
    } else if (path === "/__edit/upload") {
      const type = String(req.headers["content-type"] ?? "").split(";")[0].trim();
      if (!IMAGE_TYPES[type]) throw new Error(`${type || "this file"} is not an image type the editor accepts (JPEG, PNG, WebP, AVIF, GIF or SVG)`);
      const body = await readBody(req, MAX_UPLOAD);
      const name = `${createHash("sha256").update(body).digest("hex").slice(0, 8)}-${safeName(new URL(req.url ?? "", "http://x").searchParams.get("name") ?? "image", type)}`;
      await mkdir(opts.uploadDir, { recursive: true });
      await writeFile(join(opts.uploadDir, name), body);
      json(res, 200, { url: `${opts.uploadUrl}/${name}` });
    } else {
      json(res, 404, { error: "unknown editor route" });
    }
  } catch (error) {
    json(res, 400, { error: (error as Error).message });
  }
  return true;
}

/** Inside root, or null. */
function within(root: string, file: string): string | null {
  const full = resolve(root, file);
  return full.startsWith(root + sep) ? full : null;
}

/** Write HTML edits (each tagged with its file) into the files under dir. */
export async function saveHtmlEdits(dir: string, edits: SourceEdit[]): Promise<SaveReport> {
  const report: SaveReport = { applied: 0, failed: [], files: [] };
  const byFile = new Map<string, SourceEdit[]>();
  for (const edit of edits) byFile.set(edit.file ?? "", [...(byFile.get(edit.file ?? "") ?? []), edit]);
  for (const [file, list] of byFile) {
    const full = file.endsWith(".html") ? within(dir, file) : null;
    if (!full) {
      report.failed.push(`${file || "(no file)"}: not an HTML file in ${dir}`);
      continue;
    }
    const result = applyEdits(await readFile(full, "utf8"), list);
    report.applied += result.applied;
    report.failed.push(...result.failed.map((f) => `${file}: ${f.reason}`));
    if (result.applied) {
      await writeFile(full, result.html);
      report.files.push(file);
    }
  }
  return report;
}

const SOURCE_FILE = /\.(tsx|ts|jsx|js|mdx|md|json)$/;

async function sourceFiles(dir: string, root = dir): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sourceFiles(full, root)));
    else if (SOURCE_FILE.test(entry.name)) out.push({ path: full.slice(root.length + 1), content: await readFile(full, "utf8") });
  }
  return out;
}

export interface NextSave {
  texts?: { old: string; new: string }[];
  images?: { old: string; new: string }[];
}

/** Write text and image changes into the Next.js source under srcDir. */
export async function saveNextEdits(srcDir: string, body: NextSave): Promise<SaveReport> {
  const files = await sourceFiles(srcDir);
  const report: SaveReport = { applied: 0, failed: [], files: [] };
  const changed = new Set<string>();
  const apply = (result: ReturnType<typeof replaceText>): void => {
    if (!result.ok) return void report.failed.push(result.reason);
    files.find((f) => f.path === result.path)!.content = result.content;
    changed.add(result.path);
    report.applied++;
  };
  for (const t of body.texts ?? []) apply(replaceText(files, t.old, t.new));
  for (const i of body.images ?? []) apply(replaceSrc(files, i.old, i.new));
  for (const path of changed) await writeFile(join(srcDir, path), files.find((f) => f.path === path)!.content);
  report.files = [...changed];
  return report;
}

const tag = (mode: string): string => `<script src="/__edit/editor.js" data-mode="${mode}" defer></script>`;

/** Serve the plain-HTML target (dir, then the asset roots) with the editor. */
export function startHtmlEditor(dir: string, assetRoots: string[], port: number): Promise<Server> {
  const root = resolve(dir);
  return startStaticServer({
    roots: [root, ...assetRoots],
    port,
    host: "127.0.0.1",
    includes: true,
    liveReload: true,
    reloadIgnore: /^edited([\\/]|$)/,
    inject: tag("html"),
    readHtml: async (file, relative) => {
      const text = await readFile(file, "utf8");
      return file.startsWith(root + sep) ? annotate(text, relative) : text; // only the target's own files are editable
    },
    handle: (req, res, path) =>
      handleApi(req, res, path, {
        save: (body) => saveHtmlEdits(root, (body as { edits?: SourceEdit[] }).edits ?? []),
        uploadDir: join(root, "edited"),
        uploadUrl: "/edited",
      }),
  });
}

/** Insert the editor script into an HTML page. */
export function injectEditor(html: string, mode: string): string {
  const i = html.toLowerCase().lastIndexOf("</body>");
  return i === -1 ? html + tag(mode) : html.slice(0, i) + tag(mode) + html.slice(i);
}

/** Sit in front of `next dev` on nextPort, adding the editor to its pages. */
export function startNextEditor(projectRoot: string, nextPort: number, port: number): Promise<Server> {
  const srcDir = join(projectRoot, "src");
  const api: ApiOptions = { save: (body) => saveNextEdits(srcDir, body as NextSave), uploadDir: join(projectRoot, "public", "edited"), uploadUrl: "/edited" };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (await handleApi(req, res, path, api)) return;
    const upstream = httpRequest({ host: "127.0.0.1", port: nextPort, path: req.url, method: req.method, headers: { ...req.headers, host: `localhost:${nextPort}`, "accept-encoding": "identity" } }, (up) => {
      const isHtml = String(up.headers["content-type"] ?? "").includes("text/html");
      if (!isHtml) {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
        return;
      }
      const parts: Buffer[] = [];
      up.on("data", (c: Buffer) => parts.push(c));
      up.on("end", () => {
        const body = injectEditor(Buffer.concat(parts).toString("utf8"), "next");
        const headers = { ...up.headers };
        delete headers["content-length"];
        delete headers["transfer-encoding"];
        res.writeHead(up.statusCode ?? 200, headers);
        res.end(body);
      });
    });
    upstream.on("error", () => {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(`next dev is not answering on port ${nextPort} yet. Reload in a moment.`);
    });
    req.pipe(upstream);
  });
  // Hot reload runs over a websocket: pass the upgrade straight through.
  server.on("upgrade", (req, socket, head) => {
    const up = connect(nextPort, "127.0.0.1", () => {
      up.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok(server)));
}
