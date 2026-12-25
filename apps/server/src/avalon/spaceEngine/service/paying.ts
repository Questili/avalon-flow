import type { C, CKind } from "../lang.ts";
import { payingFields } from "../takes.ts";
import type { Rights } from "./rights.ts";

/** The kind whose records pay a bill, and its fields for which bill, how much and when. */
export type Paying = {
  readonly kind: string;
  readonly link: string;
  readonly amount: string;
  readonly day: string;
};
/** What pays a new record of this kind, where its Space says bills land there and what pays one. */
export const payingOf = (c: Pick<C, "kinds">, kind: CKind): Paying | undefined => {
  const name = kind.d.takes?.bills?.payment;
  const by = name === undefined ? undefined : c.kinds[name];
  const fields = payingFields(kind, by);
  return by && fields && { kind: by.name, ...fields };
};
/** Whether this person may record that one is paid. */
export const mayPay = (rights: Pick<Rights, "may" | "fills">, by: Paying) =>
  rights.may(by.kind, "add") &&
  [by.link, by.amount, by.day].every((name) => rights.fills(by.kind, "add", name));
