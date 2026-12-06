import { fixture, phoneOrg, rule, type Fixture } from "../read-states.ts";

const steps = [
  { do: "tap", target: "role:button:List settings" },
  { do: "type", target: "role:textbox:Name", value: "Pilot clinic quotes" },
  { do: "tap", target: "role:button:Save" },
] as const satisfies Fixture["steps"];
const problem = "Another person changed this list's settings.";
export function listSettingsChange(state: "saving" | "failed") {
  const busy = state === "saving";
  return fixture({
    id: `work.one-list.settings-${state}`,
    title: `Saving list settings: ${state}`,
    as: "owner",
    covers: busy
      ? [
          "web.one-list.pending-8",
          "web.one-list.pending-9",
          "web.one-list.pending-10",
          "web.one-list.pending-11",
          "web.one-list.pending-kin-lists-edit-archivedetail",
        ]
      : ["web.one-list.banner-error-2"],
    open: { web: "list/quotes", phone: `${phoneOrg}/lists/quotes (List → List settings)` },
    steps: busy ? steps : [...steps, { do: "scroll", target: problem }],
    rules: [
      rule(
        "kin.work.updateList",
        busy
          ? { kind: "hang" }
          : {
              kind: "fail",
              error: { _tag: "KinChatError", reason: "invalid_state", message: problem },
            },
        { list: "quotes" },
      ),
    ],
    marker: busy ? { button: "Save", disabled: true } : { text: problem, inDialog: true },
  });
}
