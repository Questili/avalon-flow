import { KinPeopleListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../types.ts";
import { answer, chatFailure } from "./fixtures.ts";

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

export async function removedTeammate(sim: SimHandle) {
  const current = decode(await sim.rpc("owner", "kin.people.list"));
  const person = current.people.find((entry) => entry.displayName === "Zoya Sheikh");
  if (person === undefined) throw new Error("Bring-back scenario requires the lifecycle team");
  await sim.setRules([
    answer(
      "kin.people.list",
      encode({
        ...current,
        joined: current.joined.filter((joined) => joined !== person.personId),
        removed: [
          ...(current.removed ?? []).filter((entry) => entry.personId !== person.personId),
          { personId: person.personId, access: "member" },
        ],
      }),
    ),
    chatFailure(
      "kin.people.createInvite",
      "conflict",
      "Zoya Sheikh already belonged to the team. Bring her back, or make a link for someone else.",
    ),
  ]);
}

export const unopenedInvite = answer("kin.people.listInvites", {
  invites: [
    {
      inviteId: "settings-wren-unopened",
      personId: null,
      displayName: "Wren Bell",
      handle: "wren-bell",
      createdAt: "2026-12-01T09:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
    },
  ],
});
