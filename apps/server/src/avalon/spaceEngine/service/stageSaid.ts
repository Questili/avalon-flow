// stageSaid.ts: what a record's stage alone settles. A page says a stage unless a word on it already does:
// "Overdue" says an invoice was issued, while "On track" says nothing of a project on hold.
import type { C, CKind, CList, Node } from "../lang.ts";
import { truthOf, type Truth } from "../truth.ts";
import { atStage, stageOnly } from "./shapes.ts";

const truths = new WeakMap<Node, Truth>();
const truthIn = (kind: CKind, node: Node): Truth => {
  const had = truths.get(node) ?? truthOf(node, ({ name }) => kind.values[name]?.node);
  truths.set(node, had);
  return had;
};
const mayHold = (c: C, kind: CKind, truth: Truth, stage: string): boolean =>
  truth.t === "test"
    ? !stageOnly(c, kind, truth.node) || atStage(c, kind, truth.node, stage) === true
    : truth.of[truth.t === "all" ? "every" : "some"]((one) => mayHold(c, kind, one, stage));

/** Whether the stage alone makes this test fail, whatever else a record says. */
export const barredAt = (c: C, kind: CKind, node: Node, stage: string): boolean =>
  !mayHold(c, kind, truthIn(kind, node), stage);

const answers = new WeakMap<Node, ReadonlyArray<Node>>();
/** That a worked out choice is each of its answers. None for any other value, nor for a yes or no. */
const answersOf = (kind: CKind, name: string): ReadonlyArray<Node> => {
  const node = kind.values[name]?.node;
  if (node?.ty.t !== "choice" || node.ty.of.every((one) => one === "yes" || one === "no"))
    return [];
  const { ty } = node;
  const had =
    answers.get(node) ??
    ty.of.map((v): Node => {
      const a: Node = { op: "value", kind: kind.name, name, ty };
      return { op: "cmp", o: "=", day: false, a, b: { op: "lit", v, ty }, ty: { t: "bool" } };
    });
  answers.set(node, had);
  return had;
};
/** Whether this value answers at a stage what it never does at another of these. */
const saysStage = (
  c: C,
  kind: CKind,
  name: string,
  stage: string,
  stages: ReadonlyArray<string>,
): boolean => {
  const all = answersOf(kind, name);
  const own = all.filter((one) => !barredAt(c, kind, one, stage));
  return (
    all.length > 0 &&
    stages.every((other) => other === stage || own.every((one) => barredAt(c, kind, one, other)))
  );
};

/** The one of these whose word already says that a record left its first stage for this one. */
export const stageSaidBy = (c: C, kind: CKind, stage: string, names: ReadonlyArray<string>) =>
  stage === kind.stages[0]
    ? undefined
    : names.find((name) => saysStage(c, kind, name, stage, kind.stages));

/** The worked out value whose word says every stage there is, and more: "Overdue" in place of "Issued". */
export const saysEveryStage = (c: C, kind: CKind, reads: (name: string) => boolean) =>
  kind.stages.length === 0
    ? undefined
    : Object.keys(kind.values).find(
        (name) =>
          reads(name) && kind.stages.every((one) => saysStage(c, kind, name, one, kind.stages)),
      );

/**
 * The first stage a list can hold, when it can hold others and nothing it shows says which. Every
 * other is said on its row, and this one isn't.
 */
export const firstOfSome = (
  c: C,
  { kind: of, where, show }: Pick<CList, "kind" | "where" | "show">,
): string | undefined => {
  const kind = c.kinds[of]!;
  if (show.includes("stage")) return undefined;
  const held = kind.stages.filter(
    (stage) => where === undefined || !barredAt(c, kind, where, stage),
  );
  if (held.length < 2) return undefined;
  const isSaid = show.some((name) => held.every((one) => saysStage(c, kind, name, one, held)));
  return isSaid ? undefined : held[0];
};
