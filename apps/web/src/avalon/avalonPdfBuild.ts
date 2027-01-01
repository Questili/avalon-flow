import * as NodeModule from "node:module";
import type { Plugin } from "vite-plus";

const WORKER = "pdfjs-dist/build/pdf.worker.min.mjs";
const LEGACY_WORKER = NodeModule.createRequire(import.meta.url).resolve(
  "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
);

// PDF.js's default build fails on Chrome 133. Its legacy build draws from Chrome 122; 113, which this
// app still builds for, shows a blank page. Library and worker must come from the same build, and
// any other path imported from the package still gets the default one.
export const avalonPdfBuild = (): Plugin => ({
  name: "avalon-pdf-build",
  enforce: "pre",
  config: () => ({
    resolve: { alias: [{ find: /^pdfjs-dist$/, replacement: "pdfjs-dist/legacy/build/pdf.mjs" }] },
  }),
  // Not an alias: Vite prebundles what an alias names, and a worker's URL can't be.
  resolveId: (id) =>
    id.startsWith(WORKER) ? `${LEGACY_WORKER}${id.slice(WORKER.length)}` : undefined,
});
