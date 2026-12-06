import { fixture, rule, type Fixture, type Marker } from "../read-states.ts";
import { object } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const prefix = "web.task-record-sheet.";
const update = "kin.work.update";
const assign = "kin.work.assign";
const changeHolder = "Zoya Sheikh. Give to someone else";
const urgent = { ...taskRecord.match, urgent: true };
const tap = (target: string) => ({ do: "tap", target }) as const;
const prioritise = [
  tap("role:button:More With, project, client and more"),
  tap("role:switch:Urgent"),
];
const give = tap(`role:button:${changeHolder}`);

export function recordAction(
  state: "more" | "holder" | "giving" | "urgent-saving" | "urgent-saved",
) {
  const steps = {
    more: [tap("role:button:More")],
    holder: [give],
    giving: [give, tap('css:[role="menuitem"] span:text-is("Dev Malhotra")')],
    "urgent-saving": prioritise,
    "urgent-saved": [...prioritise, { do: "scroll", target: "Marked urgent." }],
  } as const satisfies Record<typeof state, Fixture["steps"]>;
  const marker = {
    more: { text: "Take it back" },
    holder: { text: "Dev Malhotra" },
    giving: { text: "Saving…" },
    "urgent-saving": { text: "Saving…" },
    "urgent-saved": { text: "Marked urgent." },
  } as const satisfies Record<typeof state, Marker>;
  return fixture({
    id: `work.task-record.action-${state}`,
    title: `Task record action: ${state.replaceAll("-", " ")}`,
    as: "owner",
    open: taskRecord.open,
    steps: steps[state],
    covers: {
      more: [prefix + "menu-2"],
      holder: [prefix + "older-server-holderoncard-held-opens-givepicker-null"],
      giving: [prefix + "pending-kin-task-record-heldby"],
      "urgent-saving": [
        prefix + "pending-kin-work-copy-status",
        prefix + "pending-3",
        prefix + "pending-kin-task-record-more",
        prefix + "pending-kin-work-urgent-label",
      ],
      "urgent-saved": [prefix + "banner-success"],
    }[state],
    ...(state === "giving"
      ? { rules: [rule(assign, { kind: "hang" }, taskRecord.match)] }
      : state === "urgent-saving"
        ? { rules: [rule(update, { kind: "hang" }, urgent)] }
        : state === "urgent-saved"
          ? {
              setup: async (sim) => {
                const item = object(await sim.rpc("owner", taskRecord.method, taskRecord.match));
                if (typeof item.rev !== "number") throw new Error("Expected task revision");
                await sim.addRule(
                  rule(
                    update,
                    { kind: "replace", value: { ...item, urgent: true, rev: item.rev + 1 } },
                    urgent,
                  ),
                );
              },
            }
          : {}),
    marker: marker[state],
  });
}
