import { KinListsResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "./types.local.ts";

const decode = Schema.decodeUnknownSync(Schema.toCodecJson(KinListsResult));

export async function fixtureCurrency(sim: SimHandle) {
  const { lists } = decode(await sim.rpc("owner", "kin.work.lists", {}));
  const currency = lists.find(({ list }) => list === "invoices")?.currency;
  if (currency === undefined) throw new Error("The lifecycle seed's invoices list is required");
  return currency;
}
