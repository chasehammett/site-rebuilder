// Collects every script a site runs (external, inline, module) and the data
// files its code fetches, saves them under research/<site>/source-scripts/,
// and writes scripts.md: what each one is and what the rebuild should do.

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Page, Response } from "playwright";
import { bullets, formatBytes, mdTable } from "../shared/markdown.ts";
import { sitePaths } from "../shared/research-paths.ts";
import { fitName } from "../shared/naming.ts";
import { classifyScript, scriptSavePath, type ScriptRole } from "./script-catalog.ts";

const MAX_BYTES = 60 * 1024 * 1024;
const TYPES = new Set(["script", "xhr", "fetch", "other", "manifest"]);

export interface ScriptTag {
  src: string; // "" for inline
  type: string;
  async: boolean;
  defer: boolean;
  inHead: boolean;
  code: string; // inline only
}

export interface ScriptEntry {
  url: string; // "inline:<page>-NN" for inline scripts
  saved: string; // path under research/<site>/
  bytes: number;
  resourceType: string;
  role: ScriptRole;
  name: string;
  advice: string;
  pages: string[];
  loading: string; // "head, defer" etc. for <script> tags
  method?: string; // for fetch/xhr when not GET
}

/** In-page: every <script> tag with its loading attributes. Self-contained. */
export function probeScriptTags(): ScriptTag[] {
  return [...document.scripts].map((s) => ({
    src: s.src,
    type: s.type || "classic",
    async: s.async,
    defer: s.defer,
    inHead: s.closest("head") !== null,
    code: s.src ? "" : (s.textContent ?? "").slice(0, 200_000),
  }));
}

export class ScriptCollector {
  private bodies = new Map<string, { body: Buffer; resourceType: string; pages: Set<string>; method: string }>();
  private tags = new Map<string, { tag: ScriptTag; pages: Set<string> }>();
  private pending: Promise<void>[] = [];
  private origin = "";

  attach(page: Page, pageSlug: string): void {
    page.on("response", (res: Response) => {
      const req = res.request();
      const type = req.resourceType();
      const url = res.url();
      if (!TYPES.has(type) || url.startsWith("data:") || url.startsWith("blob:") || res.status() >= 300) return;
      const seen = this.bodies.get(url);
      if (seen) { seen.pages.add(pageSlug); return; }
      const entry: { body: Buffer; resourceType: string; pages: Set<string>; method: string } = { body: Buffer.alloc(0), resourceType: type, pages: new Set([pageSlug]), method: req.method() };
      this.bodies.set(url, entry);
      this.pending.push(res.body().then((b) => { if (b.length <= MAX_BYTES) entry.body = b; }, () => undefined));
    });
  }

  addTags(pageUrl: string, pageSlug: string, tags: ScriptTag[]): void {
    this.origin ||= new URL(pageUrl).origin;
    for (const tag of tags) {
      if (!tag.src && !tag.code.trim()) continue;
      const key = tag.src || `inline:${createHash("sha1").update(tag.code).digest("hex").slice(0, 10)}`;
      const seen = this.tags.get(key);
      if (seen) seen.pages.add(pageSlug);
      else this.tags.set(key, { tag, pages: new Set([pageSlug]) });
    }
  }

  async settle(): Promise<void> {
    await Promise.allSettled(this.pending);
    this.pending = [];
  }

  /** Save every file and write scripts.json and scripts.md. */
  async write(site: string): Promise<ScriptEntry[]> {
    await this.settle();
    const s = sitePaths(site);
    const entries: ScriptEntry[] = [];
    const taken = new Set<string>();
    const save = async (rel: string, body: Buffer | string): Promise<string> => {
      let path = rel;
      if (taken.has(path)) path = path.replace(/(\.[a-z0-9]+)?$/i, (ext) => `-${createHash("sha1").update(body).digest("hex").slice(0, 8)}${ext}`);
      taken.add(path);
      try {
        await mkdir(dirname(join(s.scriptsDir, path)), { recursive: true });
        await writeFile(join(s.scriptsDir, path), body);
      } catch {
        // A file already sits where a folder is needed (or the reverse): save it flat instead.
        path = `_flat/${createHash("sha1").update(rel).digest("hex").slice(0, 12)}-${fitName(rel.split("/").pop() ?? "file")}`;
        taken.add(path);
        await mkdir(dirname(join(s.scriptsDir, path)), { recursive: true });
        await writeFile(join(s.scriptsDir, path), body);
      }
      return `source-scripts/${path}`;
    };
    const loading = (t?: ScriptTag): string =>
      t ? [t.inHead ? "head" : "body", t.type === "module" ? "module" : "", t.async ? "async" : "", t.defer ? "defer" : ""].filter(Boolean).join(", ") : "";

    for (const [url, b] of this.bodies) {
      if (!b.body.length) continue;
      const rel = scriptSavePath(url, b.resourceType, b.body);
      const c = classifyScript(url, this.origin, b.resourceType);
      entries.push({
        url, saved: await save(rel, b.body), bytes: b.body.length, resourceType: b.resourceType, ...c,
        pages: [...b.pages], loading: loading(this.tags.get(url)?.tag), method: b.method === "GET" ? undefined : b.method,
      });
    }
    let n = 0;
    for (const [key, { tag, pages }] of this.tags) {
      if (tag.src) continue;
      const name = `inline/${[...pages][0]}-${String(++n).padStart(2, "0")}.${tag.type === "application/ld+json" ? "json" : "js"}`;
      const c = classifyScript(`inline:${key}`, this.origin, "script");
      const isData = tag.type === "application/ld+json" || tag.type === "application/json";
      entries.push({
        url: `inline:${name.slice(7)}`, saved: await save(name, tag.code), bytes: Buffer.byteLength(tag.code), resourceType: "inline",
        ...(isData ? { role: "runtime-data" as ScriptRole, name: tag.type === "application/ld+json" ? "structured data (JSON-LD)" : "inline data", advice: tag.type === "application/ld+json" ? "Keep: copy this structured data into the rebuild's <head> (check it is still accurate)." : c.advice } : c),
        pages: [...pages], loading: loading(tag),
      });
    }
    entries.sort((a, b) => a.role.localeCompare(b.role) || b.bytes - a.bytes);
    await writeFile(s.scriptsJson, JSON.stringify(entries, null, 2));
    await writeFile(s.scriptsMd, renderScripts(site, entries));
    return entries;
  }
}

export function renderScripts(site: string, entries: ScriptEntry[]): string {
  const roles = [...new Set(entries.map((e) => e.role))];
  const out = [`# Scripts and runtime data: ${site}`, "", "Every script the captured pages ran and every file their code fetched. Copies are in `source-scripts/` for reading; the rebuild should not paste them in. `npm run mirror` runs them unchanged instead.", ""];
  out.push(mdTable(["Role", "Files", "Size", "What to do"], roles.map((r) => {
    const list = entries.filter((e) => e.role === r);
    return [r, list.length, formatBytes(list.reduce((n, e) => n + e.bytes, 0)), list[0].advice];
  })));
  const dynamic = entries.filter((e) => e.method);
  if (dynamic.length) out.push("## Requests that change data", "", "These go to a server; a static rebuild or mirror needs its own endpoint for them.", "", bullets(dynamic.map((e) => `${e.method} ${e.url}`)));
  out.push("## Every file", "", mdTable(["Role", "Name", "Loading", "Size", "Pages", "URL", "Saved as"],
    entries.map((e) => [e.role, e.name, e.loading, formatBytes(e.bytes), e.pages.join(" "), e.url, e.saved])));
  return out.join("\n");
}
