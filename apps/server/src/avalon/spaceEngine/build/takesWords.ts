import type { C, CKind, Def } from "../lang.ts";
import { fieldLabel, listed, manyOf } from "./words.ts";

/** What the app files by itself (`takes.ts`), as a card says it. */
const INTAKES: Readonly<
  Record<string, { readonly what: string; readonly many?: true; readonly to: string }>
> = {
  bills: { what: "New bills", many: true, to: "kept under" },
  sent_mail: { what: "Sent mail", to: "logged under" },
  received_mail: { what: "Received mail", to: "matched with" },
  mail_read: { what: "Mail from senders you turned on", to: "kept under" },
  bank_details: { what: "Your bank details", many: true, to: "shared with" },
};
type Side = { readonly c: C; readonly def: Def };

/** `many` is set where it is only about how those records are filled in. */
type Takes = { readonly say: string; readonly many?: string };
const saysOn = (
  before: Side,
  after: Side,
  kind: string,
): ReadonlyArray<Takes & { readonly name: string }> => {
  const [had, has] = [before, after].map(({ def }) => def.kinds[kind]?.takes ?? {}) as [
    Readonly<Record<string, Readonly<Record<string, string>>>>,
    Readonly<Record<string, Readonly<Record<string, string>>>>,
  ];
  const many = manyOf(after.def, kind);
  return [...new Set([...Object.keys(had), ...Object.keys(has)])].flatMap((name) => {
    const said = (say: string, of?: string) => ({
      say,
      name,
      ...(of === undefined ? {} : { many: of }),
    });
    const intake = INTAKES[name] ?? {
      what: `What comes in as ${name.replaceAll("_", " ")}`,
      to: "kept under",
    };
    const { what, to } = intake;
    const [be, fill] = intake.many ? ["are", "fill in"] : ["is", "fills in"];
    const [was, now] = [had[name], has[name]];
    if (was === undefined) return [said(`${what} ${be} now ${to} ${many}.`)];
    if (now === undefined) return [said(`${what} ${be} no longer ${to} ${many}.`)];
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
        said(
          now.payment === undefined
            ? `A bill that comes in paid no longer adds to ${manyOf(before.def, was.payment!)}.`
            : `A bill that comes in paid now also adds to ${manyOf(after.def, now.payment)}.`,
        ),
      ),
      ...(fresh.length > 0
        ? [
            said(
              `${what} now also ${fill} ${listed(fresh.map((slot) => fieldLabel(after.def, kind, now[slot]!)))} on ${many}.`,
              many,
            ),
          ]
        : []),
      ...(others.length > fresh.length
        ? [
            said(
              `Changes what ${what.charAt(0).toLowerCase()}${what.slice(1)} ${fill} on ${many}.`,
              many,
            ),
          ]
        : []),
    ];
  });
};
/** What the app itself files in the kinds there were, or in new ones beside them, that is different now. */
export const takesSays = (before: Side, after: Side, isNew: (kind: string) => boolean) =>
  Object.keys(after.def.kinds).flatMap((kind) =>
    isNew(kind) ? [] : saysOn(before, after, kind).map((one) => ({ ...one, kind })),
  );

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
): ReadonlyArray<{ readonly kind: string; readonly say: string; readonly short: string }> =>
  Object.values(after.c.kinds).flatMap((kind) => {
    if (isNew(kind.name) || before.c.kinds[kind.name] !== undefined || !keepsWhenItCame(kind))
      return [];
    const many = manyOf(after.def, kind.name);
    return [
      {
        kind: kind.name,
        say: `Mail can now add ${many}, only from senders you turn on under Manage, From mail.`,
        short: `Mail can now add ${many}, from senders you turn on.`,
      },
    ];
  });
