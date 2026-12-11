import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRange, startStaticServer } from "../../export/static-server.ts";

describe("static server", () => {
  it("serves a mirrored extensionless file with its type next to a folder of the same name", async () => {
    const root = await mkdtemp(join(tmpdir(), "srv-"));
    await mkdir(join(root, "wss/fonts"), { recursive: true });
    await writeFile(join(root, "wss/fonts.__file.css"), "@font-face{}");
    await writeFile(join(root, "wss/fonts/a.txt"), "inside");
    await writeFile(join(root, "_headers"), "/*\n  X-Test: yes\n");
    await writeFile(join(root, "_redirects"), "/old /wss/fonts/a.txt 301\n");
    const server = await startStaticServer({ roots: [root], port: 0 });
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    try {
      const css = await fetch(`${base}/wss/fonts?families=SF`);
      expect(css.headers.get("content-type")).toMatch(/text\/css/);
      expect(css.headers.get("x-test")).toBe("yes");
      expect(await css.text()).toBe("@font-face{}");
      expect(await (await fetch(`${base}/wss/fonts/a.txt`)).text()).toBe("inside");
      const moved = await fetch(`${base}/old`, { redirect: "manual" });
      expect([moved.status, moved.headers.get("location")]).toEqual([301, "/wss/fonts/a.txt"]);
      expect((await fetch(`${base}/missing`)).status).toBe(404);
    } finally {
      server.close();
    }
  });

  it("replaces the mirror origin placeholder in text files with its own origin", async () => {
    const root = await mkdtemp(join(tmpdir(), "srv-"));
    await writeFile(join(root, "a.js"), 'new URL("__TOKEN__/_ext/cdn.com/x")');
    await writeFile(join(root, "b.png"), "__TOKEN__");
    const server = await startStaticServer({ roots: [root], port: 0, originToken: "__TOKEN__" });
    const port = (server.address() as AddressInfo).port;
    try {
      expect(await (await fetch(`http://localhost:${port}/a.js`)).text()).toBe(`new URL("http://localhost:${port}/_ext/cdn.com/x")`);
      expect(await (await fetch(`http://localhost:${port}/b.png`)).text()).toBe("__TOKEN__");
    } finally {
      server.close();
    }
  });
});

describe("byte ranges", () => {
  it("parses Range headers", () => {
    expect(parseRange("bytes=0-", 100)).toEqual([0, 99]);
    expect(parseRange("bytes=10-19", 100)).toEqual([10, 19]);
    expect(parseRange("bytes=90-500", 100)).toEqual([90, 99]);
    expect(parseRange("bytes=-10", 100)).toEqual([90, 99]);
    expect([parseRange(undefined, 100), parseRange("bytes=-", 100), parseRange("bytes=200-", 100), parseRange("items=0-1", 100), parseRange("bytes=5-2", 100), parseRange("bytes=0-", 0)]).toEqual([null, null, null, null, null, null]);
  });

  it("answers range requests for media with 206", async () => {
    const root = await mkdtemp(join(tmpdir(), "srv-"));
    await writeFile(join(root, "v.mp4"), Buffer.from("0123456789"));
    const server = await startStaticServer({ roots: [root], port: 0 });
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    try {
      const part = await fetch(`${base}/v.mp4`, { headers: { Range: "bytes=2-5" } });
      expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-5/10", "2345"]);
      const whole = await fetch(`${base}/v.mp4`);
      expect([whole.status, whole.headers.get("accept-ranges"), await whole.text()]).toEqual([200, "bytes", "0123456789"]);
    } finally {
      server.close();
    }
  });
});
