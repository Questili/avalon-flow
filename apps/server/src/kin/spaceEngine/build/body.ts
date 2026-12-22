import type { KinEngineProblemLine } from "@t3tools/contracts";
import { isMap, isSeq, parse, parseDocument } from "yaml";

import type { Def } from "../lang.ts";
import { shapeProblems } from "../shape.ts";

export type ProblemLine = typeof KinEngineProblemLine.Type;
export const problem = (
  place: string,
  say: string,
  fits: ReadonlyArray<string> = [],
): ProblemLine => ({ place, say, fits: fits.slice(0, 6) });

type Tree = Readonly<Record<string, unknown>>;
export const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const treeOf = (value: unknown): Tree => (isTree(value) ? value : {});

export type ReadBody =
  | { readonly def: Def; readonly problems: readonly [] }
  | { readonly def?: undefined; readonly problems: ReadonlyArray<ProblemLine> };

export function readBody(space: string, body: string): ReadBody {
  const doc = parseDocument(body, { prettyErrors: true });
  if (doc.errors.length)
    return {
      problems: doc.errors
        .slice(0, 10)
        .map((error) =>
          problem(
            error.linePos ? `line ${error.linePos[0].line}` : "the text",
            error.message.split("\n")[0]!.replace(/ at line \d+, column \d+:?$/, "."),
            ['Put quotes around text that holds ":" or "#".'],
          ),
        ),
    };
  const def: unknown = doc.toJS();
  if (!isTree(def))
    return { problems: [problem("the text", "Start with the Space.", [`space: ${space}`])] };
  const problems = shapeProblems(def, true).map((one) =>
    problem(one.place || "the text", one.message, one.fits),
  );
  if (def.space !== space)
    problems.push(problem("space", `This draft is for the Space "${space}".`, [space]));
  if (problems.length) return { problems };
  return { def: { kinds: {}, ...def } as unknown as Def, problems: [] };
}

export type BodyPatch = {
  readonly set?: Readonly<Record<string, unknown>>;
  readonly clear?: ReadonlyArray<string>;
};
/** Lists count from 1, as the problems that name a place do. */
const stepsOf = (path: string): ReadonlyArray<string | number> =>
  path.split(".").map((step) => (/^[1-9]\d*$/.test(step) ? Number(step) - 1 : step));

/** Changes named parts in place, so the rest of the text and its comments stay as they were. */
export function patchBody(
  body: string,
  patch: BodyPatch,
): { readonly body: string; readonly problems: ReadonlyArray<ProblemLine> } {
  const doc = parseDocument(body);
  const problems: ProblemLine[] = [];
  if (doc.errors.length)
    return {
      body,
      problems: [problem("the text", "This draft can't be read yet. Send the whole body.")],
    };
  for (const path of patch.clear ?? []) {
    const steps = stepsOf(path);
    if (doc.hasIn(steps)) doc.deleteIn(steps);
    else {
      const parent = doc.getIn(steps.slice(0, -1));
      const there = isMap(parent) ? parent.items.map((item) => String(item.key)) : [];
      problems.push(problem(path, "There is nothing here to clear.", there));
    }
  }
  for (const [path, given] of Object.entries(patch.set ?? {})) {
    const steps = stepsOf(path);
    // A part may arrive as text, as models often write it.
    const value =
      typeof given === "string" && /^\s*[{[]/.test(given)
        ? (() => {
            try {
              return parse(given) as unknown;
            } catch {
              return given;
            }
          })()
        : given;
    try {
      for (let depth = 1; depth < steps.length; depth += 1) {
        const upTo = steps.slice(0, depth);
        const here = doc.getIn(upTo);
        if (here === undefined || here === null)
          doc.setIn(upTo, doc.createNode(typeof steps[depth] === "number" ? [] : {}));
        else if (!isMap(here) && !isSeq(here)) throw new Error("not a set of parts");
      }
      doc.setIn(steps, doc.createNode(value, { flow: steps.length > 2 }));
    } catch {
      problems.push(problem(path, "This path runs through something that has no parts."));
    }
  }
  return { body: doc.toString({ lineWidth: 0 }), problems };
}
