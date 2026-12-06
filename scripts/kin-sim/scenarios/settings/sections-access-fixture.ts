import { KinAccessMeResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { answer } from "./fixtures.ts";

const access = Schema.toCodecJson(KinAccessMeResult);
const decodeAccess = Schema.decodeUnknownSync(access);
const encodeAccess = Schema.encodeSync(access);

export function sectionAccess(state: "older" | "renamed", extra: ReadonlyArray<SimRule> = []) {
  return async (sim: SimHandle) => {
    const { shell, ...identity } = decodeAccess(await sim.rpc("owner", "kin.access.me"));
    const renamed = { id: "clients", name: "Studios", noun: "studio", on: true };
    const read =
      state === "older"
        ? identity
        : {
            ...identity,
            shell: {
              rev: shell?.rev ?? 0,
              sections: [...(shell?.sections ?? []).filter(({ id }) => id !== renamed.id), renamed],
            },
          };
    await sim.setRules([...extra, answer("kin.access.me", encodeAccess(read))]);
  };
}
