import type { AvalonEngineFormField } from "@t3tools/contracts";

import type { C, CKind } from "../lang.ts";
import { payingFields } from "../takes.ts";
import type { Who } from "../types.ts";
import { rightsOf, type Rights } from "./rights.ts";

/** Changing the order of a choice in Settings does not change the option the rules call owed. */
export const owedOption = (choices: ReadonlyArray<string>) =>
  choices.find((choice) => choice === "owed");

/** What has to be theirs to fill for something a person paid themselves to be added. */
const GIVEN = ["amount", "day", "from", "payer", "payback"];

/** The kind that takes bills and keeps who paid one (`takes.ts`), and whether they may add theirs. */
export const paidThemselves = (c: C, who: Who) => {
  const kind = Object.values(c.kinds).find((one) => one.d.takes?.bills?.payer !== undefined);
  if (kind === undefined) return undefined;
  const takes = kind.d.takes!.bills!;
  const rights = rightsOf(c, who);
  return {
    kind,
    may:
      rights.may(kind.name, "add") &&
      GIVEN.every(
        (slot) => takes[slot] === undefined || rights.fills(kind.name, "add", takes[slot]),
      ),
  };
};

/** What a form's yes is sent as, beside the new record's own fields. */
export const ALREADY_PAID = "already_paid";

/** The kind whose records pay this one's, with its fields for which one, how much and when. */
export const payingOf = (c: C, kind: CKind) => {
  const by = c.kinds[kind.d.takes?.bills?.payment ?? ""];
  const fields = payingFields(kind, by);
  return by && fields && { kind: by.name, ...fields };
};
export type Paying = NonNullable<ReturnType<typeof payingOf>>;

/**
 * The yes that also records what pays a new one (`paidNow.ts`), for who may record that and take it
 * back. It goes away once somebody else is to be paid back: then the company hasn't paid.
 */
export const alreadyPaid = (
  c: C,
  rights: Rights,
  kind: CKind,
): AvalonEngineFormField | undefined => {
  const paying = payingOf(c, kind);
  if (paying === undefined || Object.hasOwn(kind.fields, ALREADY_PAID)) return undefined;
  const ours = [paying.link, paying.amount, paying.day];
  const fills = (name: string) => rights.fills(paying.kind, "add", name);
  const isAsked = Object.values(c.kinds[paying.kind]!.fields).some(
    ({ name, d, start, suggest }) =>
      d.need === true && !ours.includes(name) && !start && !(suggest && fills(name)),
  );
  if (isAsked || !ours.every(fills)) return undefined;
  if (!["add", "reverse"].every((act) => rights.may(paying.kind, act))) return undefined;
  const payback = kind.d.takes?.bills?.payback;
  return {
    name: ALREADY_PAID,
    label: "Already paid",
    type: { _tag: "yesno" },
    need: false,
    start: false,
    ...(payback === undefined ? {} : { applies: [{ field: payback, is: [""] }] }),
  };
};
