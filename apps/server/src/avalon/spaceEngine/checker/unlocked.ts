import { playExamples, trueStories } from "../examples.ts";
import { inside, type C, type CKind, type Node } from "../lang.ts";

type Said = { readonly at: string; readonly say: string };
/** An amount someone types in, and the first place that adds it up. */
type Summed = { readonly kind: string; readonly amount: string; readonly at: string };

const summedIn = (c: C): ReadonlyArray<Summed> => {
  const from = (at: string, node: Node): ReadonlyArray<Summed> => [
    ...(node.op === "agg" &&
    node.fn === "sum" &&
    node.item?.op === "field" &&
    node.item.ty.t === "money"
      ? [{ at, kind: node.kind, amount: node.item.name }]
      : []),
    ...inside(node).flatMap((one) => from(at, one)),
  ];
  return [
    ...Object.entries(c.figures).flatMap(([name, { node }]) => from(name, node)),
    ...Object.values(c.kinds).flatMap((k) =>
      Object.values(k.values).flatMap(({ name, node }) => from(`${k.name}.${name}`, node)),
    ),
  ];
};

/** `kind.field` of everything an example edits. */
const editedIn = (c: C) => {
  const edited = new Set<string>();
  playExamples(
    c,
    { ...c.def, examples: [...trueStories(c)] },
    {
      done: (cmds) => {
        for (const cmd of cmds)
          if (cmd.do === "edit")
            for (const name of Object.keys(cmd.with ?? {}))
              edited.add(`${cmd.id.slice(0, cmd.id.lastIndexOf(":"))}.${name}`);
      },
    },
  );
  return edited;
};

/** Not posted, and with no step, parent or closing that could ever lock it. */
const isNeverLocked = (k: CKind) =>
  !k.d.posted && k.stages.length === 0 && !k.part && k.closings.length === 0;

/**
 * New kinds whose amounts are added up while anyone who may edit one can still change them, which
 * no example shows is meant. Kinds that are live already aren't asked about: they can't become posted.
 */
export function unlockedMoney(
  c: C,
  live?: C,
  written?: ReadonlyArray<string>,
): ReadonlyArray<Said> {
  const open = summedIn(c).filter(({ kind, amount }) => {
    const k = c.kinds[kind]!;
    return (
      !live?.kinds[kind] &&
      (!written || written.includes(k.space)) &&
      isNeverLocked(k) &&
      // No role may set what the app fills in.
      !k.fields[amount]!.d.auto
    );
  });
  if (!open.length) return [];
  const edited = editedIn(c);
  const left = open.filter(({ kind, amount }) => !edited.has(`${kind}.${amount}`));
  return [...new Set(left.map(({ kind }) => kind))].map((kind) => {
    const of = left.filter((one) => one.kind === kind);
    const names = [...new Set(of.map(({ amount }) => amount))].join(", ");
    return {
      at: `kinds.${kind}.posted`,
      say: `${of[0]!.at} adds up ${kind}.${of[0]!.amount}, which can be changed long after it was saved, and what a past month says with it. If this is money that has moved, add \`posted: true\` to ${kind}. If it is meant to change, as a plan is, add an example that edits its ${names}.`,
    };
  });
}
