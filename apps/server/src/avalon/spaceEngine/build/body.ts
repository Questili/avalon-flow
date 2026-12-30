import type { AvalonEngineProblemLine } from "@t3tools/contracts/avalonEngine";
import {
  Document,
  isMap,
  isNode,
  isPair,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  visit,
  type YAMLMap,
} from "yaml";

import type { Def } from "../lang.ts";
import { rewritten } from "../serials.ts";
import { shapeProblems } from "../shape.ts";
import { short, yaml } from "../yaml.ts";
import { lastRead } from "./lastRead.ts";

export type ProblemLine = typeof AvalonEngineProblemLine.Type;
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

/** A word that starts with "*" points at another part of the text, which a Space never does. */
const starred = (doc: Document, lines: LineCounter): ReadonlyArray<ProblemLine> => {
  const found: ProblemLine[] = [];
  visit(doc, {
    Alias: (_key, node) => {
      const line = node.range ? lines.linePos(node.range[0]).line : undefined;
      const text = `*${node.source}`;
      found.push(
        problem(
          line === undefined ? "the text" : `line ${line}`,
          `Put quotes around "${text}". A word can't start with * without them.`,
          [JSON.stringify(text)],
        ),
      );
    },
  });
  return found.slice(0, 10);
};

const TOO_DEEP = "This has too many parts inside one another. A Space is only a few levels deep.";

const bodies = lastRead<ReadBody>();
/**
 * What is wrong with a draft's text is always an answer, never a throw: its owner has to open it.
 * Nobody may change what it gives: the next to ask for this text gets the same.
 */
export const readBody = (space: string, body: string): ReadBody =>
  bodies(
    `${space}\0${body}`,
    () => readAny(space, body),
    (one) => one.def !== undefined,
  );

function readAny(space: string, body: string): ReadBody {
  try {
    return readText(space, body);
  } catch (error) {
    if (error instanceof RangeError) return { problems: [problem("the text", TOO_DEEP)] };
    const why = error instanceof Error ? error.message : "unknown";
    return { problems: [problem("the text", `This can't be read as a Space: ${why}`)] };
  }
}

function readText(space: string, body: string): ReadBody {
  const lineCounter = new LineCounter();
  const doc = parseDocument(short(body), { prettyErrors: true, lineCounter });
  const deep = doc.errors.find((error) => error.code === "RESOURCE_EXHAUSTION");
  if (deep !== undefined)
    return {
      problems: [problem(deep.linePos ? `line ${deep.linePos[0].line}` : "the text", TOO_DEEP)],
    };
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
  const stars = starred(doc, lineCounter);
  if (stars.length) return { problems: stars };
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

/** The kinds a text names, whatever else is still wrong with it. */
export const kindsNamed = (body: string): ReadonlyArray<string> => {
  try {
    const doc = parseDocument(short(body));
    return doc.errors.length > 0 ? [] : Object.keys(treeOf(treeOf(doc.toJS()).kinds));
  } catch {
    return [];
  }
};

export type BodyPatch = {
  readonly set?: Readonly<Record<string, unknown>>;
  readonly clear?: ReadonlyArray<string>;
};
/** Lists count from 1, as the problems that name a place do. */
const stepsOf = (path: string): ReadonlyArray<string | number> =>
  path.split(".").map((step) => (/^[1-9]\d*$/.test(step) ? Number(step) - 1 : step));

/** Each field the app numbers, with how it writes them. Those with no letters could be any number. */
const patternsIn = (doc: Document): ReadonlyMap<string, string> =>
  new Map(
    Object.entries(treeOf(treeOf(doc.toJS()).kinds)).flatMap(([kind, held]) =>
      Object.entries(treeOf(treeOf(held).fields)).flatMap(([name, field]) => {
        const { type, pattern } = treeOf(field);
        return type === "serial" &&
          typeof pattern === "string" &&
          /\p{L}/u.test(pattern.replace(/\{[^}]*\}/g, ""))
          ? [[`${kind}.${name}`, pattern] as const]
          : [];
      }),
    ),
  );
/** What the examples expect to be numbered follows a pattern that changed. */
const renumber = (doc: Document, was: ReadonlyMap<string, string>) => {
  const now = patternsIn(doc);
  const changed = [...was].flatMap(([at, from]) => {
    const to = now.get(at);
    return to === undefined || to === from ? [] : [{ from, to }];
  });
  const examples = changed.length === 0 ? undefined : doc.get("examples", true);
  if (!isNode(examples)) return;
  visit(examples, {
    Pair: (_key, pair) => {
      if (String(pair.key) !== "expect" || !isMap(pair.value)) return undefined;
      for (const { value } of pair.value.items) {
        if (!isScalar(value) || typeof value.value !== "string") continue;
        const text = value.value;
        value.value =
          changed.map(({ from, to }) => rewritten(from, to, text)).find((one) => one) ?? text;
      }
      return undefined;
    },
  });
};

/** Changes named parts in place, so the rest of the text and its comments stay as they were. */
export function patchBody(
  body: string,
  patch: BodyPatch,
): { readonly body: string; readonly problems: ReadonlyArray<ProblemLine> } {
  const unread = {
    body,
    problems: [problem("the text", "This draft can't be read yet. Send the whole body.")],
  };
  const lineCounter = new LineCounter();
  let doc: ReturnType<typeof parseDocument>;
  try {
    doc = parseDocument(short(body), { lineCounter });
  } catch {
    return unread;
  }
  const problems: ProblemLine[] = [];
  if (doc.errors.length) return unread;
  // A star without quotes can't be read out, and is told below.
  const isRead = starred(doc, lineCounter).length === 0;
  const was = isRead ? patternsIn(doc) : new Map<string, string>();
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
              return yaml(given);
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
  const left = starred(doc, lineCounter);
  if (left.length) return { body, problems: [...problems, ...left] };
  renumber(doc, was);
  return { body: doc.toString({ lineWidth: 0 }), problems };
}

/** Longer than this, a definition is read by its parts. */
const WHOLE = 30_000;
/** A part longer than this is listed by the parts inside it. */
const PART = 8_000;
const NAMED = 60;

/** The parts of a long text: where each is, how long, and what it holds. */
const listParts = (map: YAMLMap, under: string): ReadonlyArray<string> =>
  map.items.flatMap((item) => {
    const path = `${under}${String(item.key)}`;
    const node = item.value;
    const long = isNode(node) && node.range ? node.range[1] - node.range[0] : 0;
    if (!isMap(node)) return [`${path} (${long})`];
    if (long > PART && node.items.some((one) => isPair(one) && isMap(one.value)))
      return listParts(node, `${path}.`);
    const names = node.items.map((one) => String(one.key));
    return [
      `${path} (${long}): ${names.slice(0, NAMED).join(", ")}${names.length > NAMED ? ", …" : ""}`,
    ];
  });

/**
 * What a reader of a definition gets: all of it, the parts asked for, or, where all of it would
 * crowd out everything else, a list of its parts to ask for.
 */
export function definitionRead(
  body: string,
  at?: ReadonlyArray<string>,
): { readonly definition: string } | { readonly missing: string } {
  if (at === undefined && body.length <= WHOLE) return { definition: body };
  let doc: ReturnType<typeof parseDocument>;
  try {
    doc = parseDocument(short(body));
  } catch {
    return { definition: body };
  }
  // A draft that can't be read yet has no parts, and whoever mends it needs its text.
  if (doc.errors.length || !isMap(doc.contents)) return { definition: body };
  if (at === undefined)
    return {
      definition: [
        `# ${body.length} characters, so these are its parts and how long each is. Read those you need with at.`,
        ...listParts(doc.contents, ""),
      ].join("\n"),
    };
  const parts: string[] = [];
  for (const path of at) {
    const steps = stepsOf(path);
    const node = doc.getIn(steps, true);
    if (node === undefined) {
      const parent = doc.getIn(steps.slice(0, -1));
      const there = isMap(parent)
        ? parent.items.map((item) => String(item.key)).slice(0, NAMED)
        : [];
      return {
        missing: `There is nothing at ${path}.${there.length ? ` There: ${there.join(", ")}.` : ""}`,
      };
    }
    parts.push(`# ${path}\n${new Document(node).toString({ lineWidth: 0 }).trimEnd()}`);
  }
  return { definition: parts.join("\n") };
}
