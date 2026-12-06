import { fixture, type Fixture, rule } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

const fold = "role:button:More With, project, client and more";
const problem = "Couldn't change who sees this.";
const change = 'css:button[aria-label^="Who can see this:"]';
const steps = [
  { do: "tap", target: fold },
  { do: "tap", target: change },
] as const satisfies Fixture["steps"];

export function taskAudience(state: "choices" | "pending" | "refused") {
  const base = {
    id: `work.share.task-audience-${state}`,
    title: `Who can see this task: ${state}`,
    as: "owner",
    open: {
      ...taskRecord.open,
      phone: `${taskRecord.open.phone} (Task → More → Who can see this)`,
    },
  } as const;
  if (state === "choices")
    return fixture({
      ...base,
      covers: ["web.share-with-teammates-row.menu", "phone.share-row.audience"],
      steps,
      marker: { text: "The whole team" },
    });
  const pending = state === "pending";
  return fixture({
    ...base,
    covers: pending
      ? ["web.share-with-teammates-row.pending-kin-work-audience-label"]
      : ["web.share-with-teammates-row.failed-const-refused-asyncresult-isfailure-outcome-2"],
    steps: [
      ...steps,
      { do: "tap", target: "role:menuitemradio:The whole team" },
      { do: "scroll", target: pending ? "Everyone on the team" : problem },
    ],
    rules: [
      rule(
        "kin.work.share",
        pending
          ? { kind: "hang" }
          : {
              kind: "fail",
              error: {
                _tag: "KinChatError",
                reason: "not_allowed",
                message: "The studio kept this task private.",
              },
            },
        { keys: ["W-1"], shared: true },
      ),
    ],
    marker: { text: pending ? "Everyone on the team" : problem },
  });
}
