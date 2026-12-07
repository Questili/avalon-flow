import { KinAccessMeResult, KinChat } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { instanceOf, readSeed } from "../../kin-verify/instance.ts";
import type { Role, SimHandle } from "../types.ts";

export const personas = {
  owner: "owner",
  "co-owner": "meera",
  lead: "dev",
  teammate: "zoya",
} as const;
export const roleMessage = "Please leave the sample carton by the blue press.";
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeAccess = Schema.decodeUnknownSync(KinAccessMeResult);

export async function lifecycle(sim: SimHandle) {
  const instance = (await sim.state()).instance;
  const seed = instance && readSeed(instanceOf(instance));
  if (!seed || seed.name !== "lifecycle")
    throw new Error("Role scenarios require an isolated simulator with the lifecycle seed");
  return seed;
}

export async function assertPersona(sim: SimHandle, role: Role) {
  const seed = await lifecycle(sim);
  const person = seed.people[personas[role]];
  const actor = decodeAccess(await sim.rpc(role, "kin.access.me"));
  const access =
    role === "lead" || role === "teammate" ? "member" : role === "co-owner" ? "co_owner" : role;
  const leads = actor.leads ?? [];
  if (
    actor.personId !== person?.personId ||
    actor.access !== access ||
    (role === "lead" && (leads.length !== 1 || leads[0]?.key !== "P-1")) ||
    (role === "teammate" && (leads.length !== 0 || actor.places?.clients !== true))
  )
    throw new Error(`Expected the real seeded ${role} capabilities`);
  return { seed, actor };
}

export async function privateMessage(sim: SimHandle) {
  const { seed } = await assertPersona(sim, "teammate");
  const peer = seed.people.arjun;
  if (!peer) throw new Error("Role seed requires Arjun");
  const { chatId } = decodeChat(
    await sim.rpc("teammate", "kin.chats.withPerson", { personId: peer.personId }),
  );
  await sim.rpc("arjun", "kin.messages.send", {
    chatId,
    body: roleMessage,
    clientMessageId: "kin-sim-role-private-message",
  });
  return chatId;
}
