import * as Effect from "effect/Effect";

import type { SpaceStore, Who } from "../types.ts";
import type { SentCmd } from "./payment.ts";
import { rightsOf } from "./rights.ts";

/**
 * Who a bill is from, said once: a supplier picked is its vendor too, and a vendor typed by the very
 * name of one supplier this person can open is that supplier. Nothing is filled from a record they
 * can't open.
 */
export const withLinks = Effect.fn("SpaceEngine.withLinks")(function* (
  { store, org, who }: { readonly store: SpaceStore; readonly org: string; readonly who: Who },
  sent: ReadonlyArray<SentCmd>,
) {
  const { c } = yield* store.company(org);
  const rights = rightsOf(c, who);
  const out: Array<SentCmd> = [];
  for (const one of sent) {
    const kind = one.do === "add" ? c.kinds[one.kind] : undefined;
    const { from, from_link: link } = kind?.d.takes?.bills ?? {};
    const ty = link === undefined ? undefined : kind?.fields[link]?.ty;
    const to = ty?.t === "link" ? c.kinds[ty.to] : undefined;
    const [name] = to?.title ?? [];
    if (
      one.do !== "add" ||
      from === undefined ||
      link === undefined ||
      to === undefined ||
      name === undefined ||
      to.fields[name]?.ty.t !== "text" ||
      ![from, link].every((field) => rights.fills(one.kind, "add", field)) ||
      !rights.reads(to.name, name)
    ) {
      out.push(one);
      continue;
    }
    const [typed, picked] = [one.with[from], one.with[link]].map((held) =>
      typeof held === "string" ? held.trim() : "",
    );
    let more: Readonly<Record<string, string>> = {};
    if (typed && !picked) {
      const found = yield* store.list(org, who, {
        kind: to.name,
        size: 1,
        filters: [{ name, is: [typed] }],
      });
      const [row] = found?.rows ?? [];
      const type = to.fields.type?.ty;
      const distinguishesVendors = type?.t === "choice" && type.of.includes("vendor");
      if (found?.count === 1 && row && (!distinguishesVendors || row.cells.type === "vendor"))
        more = { [link]: row.id };
    } else if (picked && !typed) {
      const called = (yield* store.record(org, who, picked))?.cells[name];
      if (typeof called === "string") more = { [from]: called };
    }
    out.push(Object.keys(more).length === 0 ? one : { ...one, with: { ...one.with, ...more } });
  }
  return out.every((one, at) => one === sent[at]) ? sent : out;
});
