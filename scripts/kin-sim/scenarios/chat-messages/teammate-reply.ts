import { KinChat, KinOrgsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { chatScenario, phone, web } from "./fixtures.ts";

const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const text = "The cover proofs are ready at the north desk.";

const scene = chatScenario("teammate-reply", "Project lead sees a teammate’s message", {
  as: "lead",
  covers: [...web("message", "person-text"), ...phone("message.person-text")],
  setup: async (sim) => {
    const org = decodeOrgs(await sim.rpc("lead", "kin.orgs.list"));
    const dev = org.me[0];
    if (dev === undefined) throw new Error("The lifecycle seed is missing the project lead");
    const { chatId } = decodeChat(
      await sim.rpc("arjun", "kin.chats.withPerson", {
        orgId: dev.orgId,
        personId: dev.personId,
      }),
    );
    await sim.rpc("arjun", "kin.messages.send", {
      chatId,
      body: text,
      clientMessageId: "sim-teammate-paper-reply",
    });
  },
  settle: { text },
});

export default { ...scene, open: { web: "chat:person/arjun", phone: "Home → Chats → Arjun Rao" } };
