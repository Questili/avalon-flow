// @effect-diagnostics nodeBuiltinImport:off - inlines the page's style and script into one file.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type { Against, Picture } from "./images.ts";
import { type Capture, coverageOf, scoreRun, type Run } from "./run.ts";
import type { coverage as measureCoverage } from "../core/coverage.ts";
import type { CatalogueEntry } from "../types.ts";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));

export interface PageInput {
  readonly run: Run;
  readonly catalogue: ReadonlyArray<CatalogueEntry>;
  readonly pictures: ReadonlyMap<string, Picture>;
  readonly tiers: Pick<Awaited<ReturnType<typeof measureCoverage>>, "totals" | "run">;
  readonly detailPaths?: ReadonlyMap<string, string>;
  readonly against: {
    readonly commit: string;
    readonly results: ReadonlyMap<string, Against | null>;
  } | null;
}

/** The data the page reads; kept apart from the markup so tests can check it. */
export const captureDetails = (capture: Capture) => {
  const { findings, sentences, overlays, motion } = capture;
  return { findings, sentences, overlays, motion };
};

export function pageData({ run, catalogue, pictures, against, detailPaths, tiers }: PageInput) {
  const coverage = coverageOf(catalogue, run.captures);
  return {
    run: { commit: run.commit, capturedAt: run.capturedAt },
    against: against === null ? null : { commit: against.commit },
    captures: run.captures.map((capture) => {
      const {
        findings: _findings,
        sentences: _sentences,
        overlays: _overlays,
        motion: _motion,
        groupOrder: _groupOrder,
        ...summary
      } = capture;
      const detail = detailPaths?.get(capture.key);
      return {
        ...summary,
        ...(detail ? { detail } : captureDetails(capture)),
        picture: pictures.get(capture.key) ?? { shot: null, thumb: null, width: 0, height: 0 },
        against: against?.results.get(capture.key) ?? null,
      };
    }),
    catalogueById: Object.fromEntries(catalogue.map((entry) => [entry.id, entry])),
    coverage: {
      run: tiers.run,
      totals: tiers.totals,
      rows: coverage.rows.map((row) => ({ entry: row.entry, captures: row.captures })),
      screens: coverage.screens,
      unknownCovers: coverage.unknownCovers,
    },
    scores: scoreRun(run.captures),
    failed: run.failed,
  };
}

/** JSON inside a script element: `</script>` and line separators must not end or break it. */
export const inlineJson = (value: unknown) =>
  JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** `page.html` with its style, run line and data filled in; its script reads the data. */
export function renderPage(input: PageInput) {
  const fill: Record<string, string> = {
    title: escapeHtml(`Simulator gallery, run ${input.run.commit}`),
    css: NodeFS.readFileSync(NodePath.join(HERE, "page.css"), "utf8"),
    run: escapeHtml(
      `run ${input.run.commit}${input.against === null ? "" : `, compared with ${input.against.commit}`}`,
    ),
    data: inlineJson(pageData(input)),
  };
  return NodeFS.readFileSync(NodePath.join(HERE, "page.html"), "utf8").replaceAll(
    /<!--(title|css|run|data)-->/g,
    (_, name: string) => fill[name]!,
  );
}
