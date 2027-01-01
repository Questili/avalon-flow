import * as NodeURL from "node:url";
import type { Plugin } from "vite-plus";

const WORKER = "pdfjs-dist/build/pdf.worker.min.mjs";
const LEGACY_WORKER = NodeURL.fileURLToPath(
  new URL("../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
);

/**
 * PDF.js's default build needs a browser newer than the ones this app supports: on a phone a few
 * months behind, every PDF failed with "toHex is not a function". Its legacy build, in the same
 * package, brings what they lack. Both halves must come from the same build.
 */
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
