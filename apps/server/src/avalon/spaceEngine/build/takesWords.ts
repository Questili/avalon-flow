import type { C, CKind, Def } from "../lang.ts";
import { fieldWord, listed, manyOf } from "./words.ts";

/** What the app files by itself (`takes.ts`), as a card says it. */
const INTAKES: Readonly<
  Record<string, { readonly what: string; readonly many?: true; readonly to: string }>
> = {
  bills: { what: "New bills", many: true, to: "kept under" },
  sent_mail: { what: "Sent mail", to: "logged under" },
  received_mail: { what: "Received mail", to: "matched with" },
};
type Side = { readonly c: C; readonly def: Def };

const saysOn = (before: Side, after: Side, kind: string): ReadonlyArray<string> => {
  const [had, has] = [before, after].map(({ def }) => def.kinds[kind]?.takes ?? {}) as [
    Readonly<Record<string, Readonly<Record<string, string>>>>,
    Readonly<Record<string, Readonly<Record<string, string>>>>,
  ];
  const many = manyOf(after.def, kind);
  return [...new Set([...Object.keys(had), ...Object.keys(has)])].flatMap((name) => {
    const intake = INTAKES[name] ?? {
      what: `What comes in as ${name.replaceAll("_", " ")}`,
      to: "kept under",
    };
    const { what, to } = intake;
    const [be, fill] = intake.many ? ["are", "fill in"] : ["is", "fills in"];
    const [was, now] = [had[name], has[name]];
    if (was === undefined) return [`${what} ${be} now ${to} ${many}.`];
    if (now === undefined) return [`${what} ${be} no longer ${to} ${many}.`];
    const isField = (slot: string, side: Side, name: string | undefined) =>
      name !== undefined && slot !== "payment" && side.c.kinds[kind]?.fields[name] !== undefined;
    const changed = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(
      (slot) => was[slot] !== now[slot],
    );
    const [paid, others] = [
      changed.filter((slot) => slot === "payment"),
      changed.filter((slot) => slot !== "payment"),
    ];
    const fresh = others.filter(
      (slot) => was[slot] === undefined && isField(slot, after, now[slot]),
    );
    return [
      ...paid.map(() =>
        now.payment === undefined
          ? `${what} already paid ${be} no longer kept under ${manyOf(before.def, was.payment!)} too.`
          : `${what} already paid ${be} now kept under ${manyOf(after.def, now.payment)} too.`,
      ),
      ...(fresh.length > 0
        ? [
            `${what} now also ${fill} ${listed(fresh.map((slot) => fieldWord(after.def, kind, now[slot]!)))} on ${many}.`,
          ]
        : []),
      ...(others.length > fresh.length
        ? [`Changes what ${what.toLowerCase()} ${fill} on ${many}.`]
        : []),
    ];
  });
};
/** What the app itself files in the kinds there were, or in new ones beside them, that is different now. */
export const takesSays = (
  before: Side,
  after: Side,
  isNew: (kind: string) => boolean,
): ReadonlyArray<string> =>
  Object.keys(after.def.kinds).flatMap((kind) => (isNew(kind) ? [] : saysOn(before, after, kind)));

/** Keeps when each came, and asks nobody for it: a mail gives that by itself (`feeds/SpaceFeeds.ts`). */
const keepsWhenItCame = ({ d, fields }: CKind) =>
  Object.values(fields).some(
    ({ name, start }) =>
      start?.op === "now" && !fields[name]!.d.auto && d.asks?.includes(name) === false,
  );
/** New kinds made to be filled from mail, in a Space that was there. */
export const mailSays = (
  before: Side,
  after: Side,
  isNew: (kind: string) => boolean,
): ReadonlyArray<{ readonly say: string; readonly short: string }> =>
  Object.values(after.c.kinds).flatMap((kind) => {
    if (isNew(kind.name) || before.c.kinds[kind.name] !== undefined || !keepsWhenItCame(kind))
      return [];
    const many = manyOf(after.def, kind.name);
    return [
      {
        say: `Mail can now add ${many}. None is read for them until you turn on a sender under Manage, From mail.`,
        short: `Mail can now add ${many}, from senders you turn on.`,
      },
    ];
  });
