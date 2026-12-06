// @effect-diagnostics globalDate:off - live proof sets a real reminder safely in the future.
import { KinHostStatus, KinScheduledList } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { directStudioChat } from "./cards.ts";
import { listPhone, listWeb, scene, text } from "./shared.ts";

const title = "Take the linen swatch to the studio";
const decodeList = Schema.decodeUnknownSync(KinScheduledList);
const decodeHost = Schema.decodeUnknownSync(KinHostStatus);
const isReminderResult = Schema.is(
  Schema.Struct({
    result: Schema.Struct({
      structuredContent: Schema.Struct({ scheduled: Schema.Literal("reminder") }),
    }),
  }),
);

export default scene({
  id: "list-live-reminder",
  title: "A reminder created through the agent appears in the teammate's Scheduled list",
  as: "teammate",
  covers: ["phone.scheduled.upcoming"],
  setup: async (sim) => {
    const read = async () =>
      decodeList(await sim.rpc("teammate", "kin.scheduled.list", { scope: "mine" }));
    if ((await read()).items.some((item) => item.title === title && !item.completed)) return;
    const { chatId } = await directStudioChat(sim, "teammate");
    const { startedAt } = decodeHost(await sim.rpc("owner", "kin.host.status"));
    const due = new Date(
      Math.max(Date.now(), Date.parse(startedAt)) + 7 * 86_400_000,
    ).toISOString();
    const results = await sim.agentSay({
      agent: "chief",
      person: "teammate",
      say: "Remind me to take the linen swatch to the studio.",
      calls: [
        {
          name: "kin_defer",
          arguments: {
            what: title,
            due,
            onDue: "remind",
            chatId,
            sourceEventId: "$event",
          },
        },
      ],
    });
    if (
      !results.some((result) => result.name === "kin_defer" && isReminderResult(result.response))
    ) {
      throw new Error(
        `The scripted agent couldn't create the reminder: ${JSON.stringify(results)}`,
      );
    }
  },
  open: { web: listWeb, phone: listPhone },
  settle: text(title),
  proof: { roles: ["teammate"], visible: ["Just reminds"] },
});
