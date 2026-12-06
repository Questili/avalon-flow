import { KinPeopleListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../types.ts";
import { answer } from "./fixtures.ts";

const wire = Schema.toCodecJson(KinPeopleListResult);
const decode = Schema.decodeUnknownSync(wire);
const encode = Schema.encodeSync(wire);

export function teamSize(size: 1 | 35) {
  return async (sim: SimHandle) => {
    const current = decode(await sim.rpc("owner", "kin.people.list"));
    const owner = current.people.find((person) => person.access === "owner");
    if (owner === undefined) throw new Error("Team scenarios require the seeded owner");
    const people = [
      owner,
      ...Array.from({ length: size - 1 }, (_, n) => ({
        personId: `person_settings_paper_${n + 1}`,
        orgId: owner.orgId,
        handle: `catalogue-${n + 1}`,
        displayName: `Paper Catalogue Contributor ${String(n + 1).padStart(2, "0")}`,
        githubLogin: null,
        access: "member",
      })),
    ];
    const answerBody = encode(
      decode({ people, joined: people.map(({ personId }) => personId), places: [], removed: [] }),
    );
    await sim.setRules([
      answer("kin.people.list", answerBody),
      answer("kin.people.listInvites", { invites: [] }),
    ]);
  };
}
