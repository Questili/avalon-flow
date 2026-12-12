// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- serves the panel as one self-contained page.
//   node scripts/kin-sim/panel/serve.ts <out.html>   writes the page to open as a file with ?control=
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const STATIC_DIR = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "static",
);

/** Dependency order: each module only uses names from the ones before it. */
const MODULES = ["logic.js", "dom.js", "api.js", "traffic.js", "tape.js", "main.js"];

const read = (name: string) => NodeFS.readFileSync(NodePath.join(STATIC_DIR, name), "utf8");

/**
 * The page with its stylesheet and modules inlined. Chrome refuses module imports from a
 * `file://` page, so one inline module is what lets the same page open as a file.
 */
export const standalonePanel = (source?: {
  readonly control: string;
  readonly key: string;
}): string => {
  const script = MODULES.map((name) =>
    read(name)
      .replace(/^import[\s\S]*?from\s+"\.\/[a-z-]+\.js";\n/gm, "")
      .replace(/^export (?=(?:async )?(?:function|const|let|class)\b)/gm, ""),
  ).join("\n");
  const metadata =
    source === undefined
      ? ""
      : `<meta name="sim-control" content="${source.control}"><meta name="sim-file-key" content="${source.key}">`;
  return read("index.html")
    .replace("</head>", () => `${metadata}</head>`)
    .replace(
      '<link rel="stylesheet" href="panel.css" />',
      () => `<style>\n${read("panel.css")}</style>`,
    )
    .replace(
      '<script type="module" src="main.js"></script>',
      () => `<script type="module">\n${script}</script>`,
    );
};

/**
 * What the control port answers for a `/sim/panel…` path, or undefined when the path is not
 * the panel's.
 */
export const panelAsset = (
  pathname: string,
): { readonly type: string; readonly body: string } | undefined =>
  pathname === "/sim/panel" || pathname === "/sim/panel/"
    ? { type: "text/html; charset=utf-8", body: standalonePanel() }
    : undefined;

/** Loopback pages and the panel opened as a file (`Origin: null`) may call the control API. */
export const allowedOrigin = (origin: string | undefined): string | undefined => {
  if (origin === undefined) return undefined;
  if (origin === "null") return origin;
  try {
    const host = new URL(origin).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" ? origin : undefined;
  } catch {
    return undefined;
  }
};

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (out === undefined) {
    console.error("usage: node scripts/kin-sim/panel/serve.ts <out.html>");
    process.exit(2);
  }
  NodeFS.writeFileSync(out, standalonePanel());
  console.log(`wrote ${out}; open it with ?control=http://127.0.0.1:<control port>`);
}
