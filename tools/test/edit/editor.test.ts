// Runs the editor end to end in a real browser on a copy of the demo rebuild:
// type into text, replace an image, save, and check the file changed in
// exactly those places and nowhere else.
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveNextEdits, startHtmlEditor } from "../../edit/edit-server.ts";

const DEMO = join(import.meta.dirname, "../../../examples/harbor-hardware/rebuild");
const PORT = 5391;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

let browser: Browser;
let server: Server;
let dir: string;
let original: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "editor-"));
  await cp(DEMO, dir, { recursive: true });
  original = await readFile(join(dir, "index.html"), "utf8");
  server = await startHtmlEditor(dir, [], PORT);
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
  server.close();
  await rm(dir, { recursive: true, force: true });
});

describe("npm run edit (html target)", () => {
  it("writes typed text and a replaced image into the source, changing nothing else", async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.goto(`http://localhost:${PORT}/`);
    await page.locator("[data-se-toolbar]").locator("button.toggle").click();

    // Retype the headline and one word of a card.
    await page.locator("h1").click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Maui's go-to hardware store & more");
    const card = page.locator("article.card p").first();
    await card.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Delivery available.");
    // Links do not navigate while editing.
    await page.locator("a.btn").click();
    expect(new URL(page.url()).hash).toBe("");

    // Replace the hero image.
    const chooser = page.waitForEvent("filechooser");
    await page.locator("img").first().click();
    await (await chooser).setFiles({ name: "New Hero.png", mimeType: "image/png", buffer: PNG });
    await expect.poll(() => page.locator("img").first().getAttribute("src")).toMatch(/^\/edited\/[0-9a-f]{8}-new-hero\.png$/);
    expect(await page.locator("[data-se-toolbar]").locator(".count").textContent()).toBe("3 changes");

    await Promise.all([page.waitForEvent("load"), page.locator("[data-se-toolbar]").locator("button.save").click()]);
    await expect.poll(() => page.locator("[data-se-toolbar]").locator(".note").textContent()).toBe("Saved 3 changes to index.html.");

    const saved = await readFile(join(dir, "index.html"), "utf8");
    const upload = (await readdir(join(dir, "edited")))[0];
    expect(upload).toMatch(/^[0-9a-f]{8}-new-hero\.png$/);
    expect(saved).toBe(
      original
        .replace("<h1>Everything for the job, since 1998.</h1>", "<h1>Maui's go-to hardware store &amp; more</h1>")
        .replace("by the day or the week.</p>", "by the day or the week. Delivery available.</p>")
        .replace('<img src="hero.svg"', `<img src="/edited/${upload}"`),
    );
    expect(await page.locator("h1").textContent()).toBe("Maui's go-to hardware store & more");
    await page.close();
  });

  it("refuses saves from other origins and files outside the target", async () => {
    const cross = await fetch(`http://localhost:${PORT}/__edit/save`, { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
    expect(cross.status).toBe(403);
    const outside = await fetch(`http://localhost:${PORT}/__edit/save`, {
      method: "POST",
      headers: { origin: `http://localhost:${PORT}`, "content-type": "application/json" },
      body: JSON.stringify({ edits: [{ file: "../escape.html", start: 0, tag: "p", kind: "text", changes: [{ old: "a", new: "b" }] }] }),
    });
    expect(await outside.json()).toEqual({ applied: 0, failed: [`../escape.html: not an HTML file in ${dir}`], files: [] });
    const notImage = await fetch(`http://localhost:${PORT}/__edit/upload?name=x.html`, { method: "POST", headers: { origin: `http://localhost:${PORT}`, "content-type": "text/html" }, body: "<script>" });
    expect(notImage.status).toBe(400);
  });
});

describe("saveNextEdits", () => {
  it("writes text and image changes into src/ files and reports what it could not place", async () => {
    const src = await mkdtemp(join(tmpdir(), "editor-src-"));
    await writeFile(join(src, "Hero.tsx"), `export const Hero = () => <h1>Everything for the job,{" "}since 1998.</h1>;\nexport const Img = () => <img src="/sites/demo/hero.svg" />;\n`);
    const report = await saveNextEdits(src, {
      texts: [{ old: "Everything for the job, since 1998.", new: "Tools {and} paint" }, { old: "Missing words", new: "x" }],
      images: [{ old: "/sites/demo/hero.svg", new: "/edited/abc-new.png" }],
    });
    expect(report).toEqual({ applied: 2, failed: ['"Missing words" was not found in src/ (it may come from data or be built in code)'], files: ["Hero.tsx"] });
    expect(await readFile(join(src, "Hero.tsx"), "utf8")).toBe(`export const Hero = () => <h1>Tools &#123;and&#125; paint</h1>;\nexport const Img = () => <img src="/edited/abc-new.png" />;\n`);
    await rm(src, { recursive: true, force: true });
  });
});
