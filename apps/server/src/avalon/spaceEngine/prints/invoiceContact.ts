// invoiceContact.ts: who a client's Space says gets its invoices.
import { type C, type CKind, type Node, walk } from "../lang.ts";
import type { Rights } from "../service/rights.ts";
import type { ListAsk, RawRow } from "../types.ts";
import type { PrintDef } from "./words.ts";

/** The field that says a person gets the invoices, as the ready-made Clients Space names it. */
const GETS_INVOICES = "billing";

/** A rule that only says what fields of the record itself are, as filters; undefined for any other. */
const plainFilters = (
  rule: Node,
): ReadonlyArray<{ readonly name: string; readonly is: readonly [string] }> | undefined => {
  if (rule.op === "and") {
    const [a, b] = [plainFilters(rule.a), plainFilters(rule.b)];
    return a && b && [...a, ...b];
  }
  if (rule.op !== "cmp" || rule.o !== "=" || rule.b.op !== "lit") return undefined;
  const { a, b } = rule;
  if (typeof b.v !== "string") return undefined;
  if (a.op === "field") return [{ name: a.name, is: [b.v] }];
  return a.op === "stage" ? [{ name: "stage", is: [b.v] }] : undefined;
};

/** The linked record an invoice is made out to, when the page names it and not somebody else. */
const billedRecord = (
  kind: CKind,
  print: PrintDef | undefined,
  row: RawRow,
  linkedRows: ReadonlyMap<string, RawRow>,
): RawRow | undefined => {
  // Only a page that says where to pay is an invoice: a quote or a receipt goes to others.
  if (!print?.to || !print.company?.some((one) => one === "bank" || one === "upi")) return;
  const named = kind.values[print.to.name]?.node;
  if (named === undefined) return;
  const through: Array<Extract<Node, { op: "via" }>> = [];
  walk(named, (one) => void (one.op === "via" && through.push(one)));
  const [via, another] = through;
  if (via === undefined || another !== undefined || via.x.op !== "field") return;
  const id = row.cells[via.link];
  const billed = typeof id === "string" ? linkedRows.get(id) : undefined;
  const name = billed?.cells[via.x.name];
  return typeof name === "string" && name === row.cells[print.to.name] ? billed : undefined;
};

/**
 * How to find the one person who gets the invoices of whom this one is made out to, and the field
 * with their address. Undefined unless the Spaces say all of it: a kind that files mail by person,
 * and its rule that one person there at a time gets the invoices.
 */
export const invoiceContactAsk = (
  c: C,
  rights: Rights,
  kind: CKind,
  print: PrintDef | undefined,
  row: RawRow,
  linkedRows: ReadonlyMap<string, RawRow>,
): { readonly ask: ListAsk; readonly address: string } | undefined => {
  const billed = billedRecord(kind, print, row, linkedRows);
  if (billed === undefined) return;
  const asks = Object.values(c.kinds).flatMap((of) => {
    const { from: address, about } = of.d.takes?.received_mail ?? {};
    const ty = about === undefined ? undefined : of.fields[about]?.ty;
    if (address === undefined || about === undefined) return [];
    if (ty?.t !== "link" || ty.to !== billed.kind) return [];
    const { fields, where } = of.unique ?? {};
    if (where === undefined || fields?.length !== 1 || fields[0] !== about) return [];
    const filters = plainFilters(where);
    if (!filters?.some((one) => one.name === GETS_INVOICES && one.is[0] === "yes")) return [];
    if (![address, about, ...filters.map((one) => one.name)].every((n) => rights.reads(of.name, n)))
      return [];
    return [
      {
        address,
        ask: { kind: of.name, linked: { field: about, to: billed.id }, filters, size: 2 },
      },
    ];
  });
  return asks.length === 1 ? asks[0] : undefined;
};
