import {
  KinChat,
  KinMessageId,
  KinOrgsListResult,
  KinWaitingId,
  type KinWaitingItem,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { at, backlogScene, chatListSnapshot, chatScenario, phone } from "./fixtures.ts";

const name = "system-agents-link";
const title = "A no-agent notice links to Agents";
const messageId = KinMessageId.make("kin-no-lead:sim-print-confirmation");
const scene = {
  covers: phone("message.system-agents-link"),
  settle: { text: "Open agents" },
} as const;

const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeOrgs = Schema.decodeUnknownSync(KinOrgsListResult);

export default chatScenario(name, title, {
  ...scene,
  setup: async (sim) => {
    const { me, orgs } = decodeOrgs(await sim.rpc("owner", "kin.orgs.list"));
    const chief = orgs[0]?.agents.find((agent) => agent.displayName === "Chief of staff");
    const viewer = me[0];
    if (chief === undefined || viewer === undefined)
      throw new Error("The lifecycle seed is missing");
    const { chatId, orgId } = decodeChat(
      await sim.rpc("owner", "kin.chats.createDirect", { agentId: chief.agentId }),
    );
    const snapshot = chatListSnapshot(
      await sim.rpc("owner", "kin.chats.subscribe", { resumeFrom: null }),
    );
    const wait = {
      waitingId: KinWaitingId.make("sim-no-agent-waiting"),
      orgId,
      personId: viewer.personId,
      chatId,
      messageId,
      widgetId: null,
      reason: "question",
      createdAt: at,
      resolvedAt: null,
      resolution: null,
    } satisfies KinWaitingItem;
    await backlogScene(name, title, {
      ...scene,
      messages: [
        { by: "viewer", body: "Please collect the cover proofs." },
        {
          by: "system",
          messageId,
          body: "No agent is running\n\nNobody is awake to read this request. Open Agents to see why.",
        },
      ],
      rules: [
        {
          id: "no-agent-inbox",
          match: { method: "kin.chats.subscribe" },
          action: { kind: "replace", value: { ...snapshot, waiting: [...snapshot.waiting, wait] } },
        },
      ],
    }).setup?.(sim);
  },
});
