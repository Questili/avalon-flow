// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - builds the gallery page (and contact sheets) beside a capture run.
//   node scripts/kin-sim/gallery/build.ts <run dir> [--against <other run dir>] [--catalogue <dir>]... [--sheets]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { ASSETS, compareRuns, pool, thumbnails, writeSheets } from "./images.ts";
import { captureDetails, inlineJson, renderPage } from "./page.ts";
import { readCatalogue, readRun } from "./run.ts";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
export const REPO_CATALOGUE = NodePath.resolve(HERE, "..", "catalogue");

export interface BuildOptions {
  readonly runDir: string;
  readonly against?: string;
  readonly catalogue?: ReadonlyArray<string>;
  readonly sheets?: boolean;
}

export async function build(options: BuildOptions) {
  const runDir = NodePath.resolve(options.runDir);
  const catalogueDirs =
    options.catalogue !== undefined && options.catalogue.length > 0
      ? options.catalogue.map((dir) => NodePath.resolve(dir))
      : [NodePath.join(runDir, "catalogue"), REPO_CATALOGUE];
  const catalogue = readCatalogue(catalogueDirs);
  const run = readRun(runDir, catalogue);
  const pictures = await thumbnails(runDir, run.captures);
  let against = null;
  if (options.against !== undefined) {
    const otherDir = NodePath.resolve(options.against);
    const other = readRun(otherDir, catalogue);
    against = {
      commit: other.commit,
      results: await compareRuns(runDir, otherDir, run.captures, other.captures),
    };
  }
  const detailPaths = new Map<string, string>();
  if (run.captures.length > 500) {
    const dir = `${ASSETS}/details`;
    NodeFS.mkdirSync(NodePath.join(runDir, dir), { recursive: true });
    await pool(
      run.captures.map((capture, index) => ({ capture, index })),
      8,
      async ({ capture, index }) => {
        const path = `${dir}/${index}.js`;
        await NodeFS.promises.writeFile(
          NodePath.join(runDir, path),
          `document.currentScript.captureDetails = ${inlineJson(captureDetails(capture))};\n`,
        );
        detailPaths.set(capture.key, path);
      },
    );
  }
  const page = NodePath.join(runDir, "index.html");
  NodeFS.writeFileSync(page, renderPage({ run, catalogue, pictures, against, detailPaths }));
  const sheets =
    options.sheets === true ? await writeSheets(runDir, run.captures, pictures, run.commit) : [];
  return { page, run, catalogue, sheets };
}

export async function runGalleryCli(args: ReadonlyArray<string>) {
  const { values, positionals } = NodeUtil.parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      against: { type: "string" },
      catalogue: { type: "string", multiple: true },
      sheets: { type: "boolean" },
    },
  });
  const runDir = positionals[0];
  if (runDir === undefined)
    throw new Error(
      "Usage: kin-sim gallery <run dir> [--against <other run dir>] [--catalogue <dir>]... [--sheets]",
    );
  const started = performance.now();
  const result = await build({
    runDir,
    ...(values.against === undefined ? {} : { against: values.against }),
    ...(values.catalogue === undefined ? {} : { catalogue: values.catalogue }),
    sheets: values.sheets === true,
  });
  const missing =
    result.catalogue.length === 0
      ? "no catalogue found"
      : `${result.catalogue.length} catalogue entries`;
  console.log(
    `${result.run.captures.length} captures, ${result.run.failed.length} failed, ${missing}, in ${Math.round(performance.now() - started)} ms`,
  );
  console.log(`gallery: ${result.page}`);
  if (result.sheets.length > 0)
    console.log(
      `sheets: ${result.sheets.length} in ${NodePath.join(NodePath.resolve(runDir), "sheets")} (index.md lists them)`,
    );
}

if (import.meta.main) await runGalleryCli(process.argv.slice(2));
