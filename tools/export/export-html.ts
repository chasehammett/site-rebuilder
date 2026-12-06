// `npm run export:html`: turn the plain-HTML target into a deployable folder.
// Copies html/ to dist/html/, inlines section partials, copies only the
// captured assets the pages actually reference, minifies CSS, and gives the
// site's own CSS and JS content-hashed names under assets/ so hosts can cache
// them forever.

import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { ROOT } from "../shared/research-paths.ts";
import { fingerprintPath, minifyCss, rewriteRefs } from "./fingerprint.ts";
import { inlinePartials, referencedSitePaths } from "./html-assets.ts";

async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await files(p)));
    else out.push(p);
  }
  return out;
}

export async function exportHtml(): Promise<{ dir: string; pages: number; assets: number }> {
  const src = join(ROOT, "html");
  const dist = join(ROOT, "dist", "html");
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  const all = (await files(src)).map((f) => relative(src, f)).filter((p) => !p.startsWith("partials/") && p !== "README.md");
  const referenced = new Set<string>();
  let pages = 0;

  // Read and transform text files first; CSS and JS get their final hashed names.
  const texts = new Map<string, string>();
  for (const relPath of all.filter((p) => /\.(html|css|js)$/.test(p))) {
    let text = await readFile(join(src, relPath), "utf8");
    if (relPath.endsWith(".html")) {
      text = await inlinePartials(text, (p) => readFile(join(src, p), "utf8"));
      pages++;
    }
    if (relPath.endsWith(".css")) text = minifyCss(text);
    texts.set(relPath, text);
  }
  // CSS can reference other CSS (@import), so rename leaves first: hash JS, then CSS after its refs are rewritten.
  const renames = new Map<string, string>();
  for (const ext of [".js", ".css"]) {
    for (const [relPath, text] of texts) {
      if (!relPath.endsWith(ext)) continue;
      const rewritten = rewriteRefs(text, renames);
      texts.set(relPath, rewritten);
      renames.set(relPath, fingerprintPath(relPath, rewritten));
    }
  }
  for (const [relPath, raw] of texts) {
    const text = rewriteRefs(raw, renames);
    const target = join(dist, renames.get(relPath) ?? relPath);
    await mkdir(dirname(target), { recursive: true });
    referencedSitePaths(text).forEach((p) => referenced.add(p));
    await writeFile(target, text);
  }
  for (const relPath of all.filter((p) => !texts.has(p))) {
    await mkdir(dirname(join(dist, relPath)), { recursive: true });
    await cp(join(src, relPath), join(dist, relPath));
  }

  // Sequences are referenced by folder; copy the whole folder.
  let assets = 0;
  for (const p of referenced) {
    const from = join(ROOT, "public", p);
    const info = await stat(from).catch(() => null);
    if (!info) {
      console.log(`  warning: ${p} is referenced but missing from public/`);
      continue;
    }
    await cp(from, join(dist, p), { recursive: true });
    assets++;
  }
  return { dir: dist, pages, assets };
}
