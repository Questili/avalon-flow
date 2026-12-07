import { fixture, rule, type Fixture } from "../read-states.ts";
import { stockCheck, stockDef, stockFixture, stockList, stockOpen } from "./stock.ts";

const change = { do: "tap", target: "role:button:Change" } as const;
const submit = { do: "tap", target: "role:button:Save" } as const;
const invalid = "Type the number to compare with, such as 10.";

export function listWatch(
  state:
    | "reminder"
    | "number"
    | "side"
    | "compare"
    | "pending"
    | "bad-number"
    | "stop"
    | "category"
    | "late"
    | "settings",
) {
  const completion: Record<typeof state, NonNullable<Fixture["steps"]>> = {
    reminder: [{ do: "tap", target: "role:combobox:Remind on" }],
    number: [change, { do: "tap", target: "role:combobox:Number" }],
    side: [change, { do: "tap", target: "role:combobox:Is" }],
    compare: [change, { do: "tap", target: "role:combobox:Compared with" }],
    pending: [change, { do: "type", target: "role:textbox:The number", value: "17" }, submit],
    "bad-number": [change, submit],
    stop: [{ do: "tap", target: "role:button:Stop warning" }],
    category: [{ do: "tap", target: "role:combobox:Category" }],
    late: [],
    settings: [
      { do: "tap", target: "role:button:List settings" },
      { do: "scroll", target: "Old stock room" },
    ],
  };
  return fixture({
    id: `work.one-list.stock-${state}`,
    title: `Pilot stock list: ${state}`,
    as: "owner",
    open: stockOpen,
    steps: completion[state],
    covers: {
      reminder: ["web.one-list.popover"],
      number: ["web.one-list.popover-2"],
      side: ["web.one-list.popover-kin-list-watch-below"],
      compare: ["web.one-list.popover-kin-list-watch-anumber", "web.one-list.variant-draft-other"],
      pending: [
        "web.one-list.pending",
        "web.one-list.pending-3",
        "web.one-list.pending-4",
        "web.one-list.pending-5",
        "web.one-list.pending-6",
        "web.one-list.pending-kin-list-watch-save",
        "web.one-list.pending-7",
      ],
      "bad-number": ["web.one-list.banner-error"],
      stop: ["web.one-list.pending-kin-list-watch-stop", "web.one-list.pending-2"],
      category: ["web.one-list.popover-kin-lists-anycategory"],
      late: ["web.one-list.variant-row-late", "web.one-list.badge-error-kin-lists-late"],
      settings: [
        "web.one-list.variant-kinlistcantogglepayments-def",
        "web.one-list.variant-kinlistcanopentoteam-def",
        "web.one-list.variant-field-retired",
      ],
    }[state],
    setup: stockFixture(
      state === "stop" ? { ...stockDef, check: stockCheck } : stockDef,
      undefined,
      state === "pending" || state === "stop"
        ? [rule("kin.work.updateList", { kind: "hang" }, { list: stockList })]
        : [],
    ),
    proofRules: [
      "work.kin.access.me.replace",
      "work.kin.work.lists.replace",
      "work.kin.work.list.replace",
      ...(state === "pending" || state === "stop" ? ["work.kin.work.updateList.hang"] : []),
    ],
    marker:
      state === "pending"
        ? { button: "Save", disabled: true }
        : state === "stop"
          ? { button: "Stop warning", disabled: true }
          : {
              text: {
                reminder: "Print day",
                number: "Reorder at",
                side: "above",
                compare: "Reorder at",
                "bad-number": invalid,
                category: "Paper",
                late: "Overdue",
                settings: "Old stock room",
              }[state],
            },
  });
}
