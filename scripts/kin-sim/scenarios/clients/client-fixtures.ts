import { KinPartyPage, type KinClientTouch } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { date } from "./deal-fixtures.ts";
import { reply } from "./shared.ts";

export const clientKey = "C-1";
export const clientName = "Lumen Grove Clinics";
export const loggedNote = "We agreed to send printed samples before the site visit.";
export const readClient = Schema.decodeUnknownSync(KinPartyPage);

export function clientFixture(
  patch: (page: KinPartyPage) => KinPartyPage,
  otherRules: ReadonlyArray<SimRule> = [],
  as = "owner",
) {
  return async (sim: SimHandle) => {
    const page = readClient(await sim.rpc(as, "kin.work.party", { key: clientKey }));
    await sim.setRules([reply("kin.work.party", patch(page), { key: clientKey }), ...otherRules]);
  };
}

export function loggedTouch(index = 0): KinClientTouch {
  return {
    id: `sim-touch-${index + 1}`,
    at: date,
    kind: index % 2 === 0 ? "call" : "email",
    note:
      index === 0
        ? loggedNote
        : `Sample review ${index + 1}. ${"We discussed revised artwork, recycled stocks and the full print schedule. ".repeat(4).trim()}`,
    who: "Rhea Kapoor",
    logged: true,
    record: null,
  };
}

export function withTouches(touches: ReadonlyArray<KinClientTouch>, ...rules: SimRule[]) {
  return clientFixture(
    (page) => ({
      ...page,
      party: { ...page.party, lastContactAt: touches[0]?.at ?? null },
      touches,
    }),
    rules,
  );
}
