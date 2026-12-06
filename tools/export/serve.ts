// Command-line wrapper for the static server.
//   npm run preview            serves out/ (the Next.js static export) on :4000
//   npm run dev:html           serves html/ on :3000, falling back to public/ for /sites/... assets,
//                              resolves <!-- include partials/... --> markers like the export does,
//                              and reloads the browser when a file in html/ changes
//   node tools/export/serve.ts --dir dist/html --port 4000

import { resolve } from "node:path";
import { ROOT } from "../shared/research-paths.ts";
import { startStaticServer } from "./static-server.ts";

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const roots = arg("dir", "out").split(",").map((d) => resolve(ROOT, d));
const port = Number(arg("port", "4000"));
await startStaticServer({ roots, port, includes: process.argv.includes("--includes"), liveReload: process.argv.includes("--live") });
console.log(`Serving ${roots.map((r) => r.slice(ROOT.length + 1) || r).join(" + ")} at http://localhost:${port}`);
