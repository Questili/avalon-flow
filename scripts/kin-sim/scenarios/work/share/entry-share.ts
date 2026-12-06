import { fixture, phoneWork, rule } from "../read-states.ts";

export function entryShare(state: "pending" | "refused") {
  const pending = state === "pending";
  const visible = pending
    ? "Teammates who can see Money read its figures."
    : "Couldn't change who sees this.";
  return fixture({
    id: `work.share.entry-share-${state}`,
    title: `Share a quote with the team: ${state}`,
    as: "owner",
    covers: pending
      ? ["web.share-with-teammates-row.pending", "phone.share-row.share"]
      : ["web.share-with-teammates-row.failed-const-refused-asyncresult-isfailure-outcome"],
    open: { web: "list/quotes?task=QT-2", phone: `${phoneWork}/QT-2 (Quote → Share with team)` },
    steps: [
      { do: "tap", target: "role:switch:Share with team" },
      { do: "scroll", target: visible },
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
                message: "Only the project lead and owner can see the quote.",
              },
            },
        { keys: ["QT-2"], shared: true },
      ),
    ],
    marker: { text: visible, inDialog: true },
  });
}
