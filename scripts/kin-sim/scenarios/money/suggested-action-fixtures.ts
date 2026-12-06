import { failure, hang, scene, tap } from "./fixtures.ts";
import { moneySummary } from "./summary-fixtures.ts";

export function suggestedAction(mode: "keep" | "decline" | "refuse") {
  const keeping = mode !== "decline";
  const rule =
    mode === "refuse"
      ? failure("kin.work.confirm", "not_allowed")
      : hang(keeping ? "kin.work.confirm" : "kin.work.decline");
  return scene(
    `look.suggested-${mode}`,
    `A suggested expense: ${mode}`,
    "money?money=look",
    mode === "refuse" ? "This money request did not complete." : "Printed sample pack",
    {
      setup: moneySummary("suggested", rule),
      phone: "Money → To look at → Suggested expenses → " + (keeping ? "Keep" : "Not needed"),
      steps: [tap(keeping ? "Keep" : "Not needed")],
      covers: [
        mode === "keep"
          ? "web.money-suggested.pending-kin-work-copy-keep"
          : mode === "decline"
            ? "web.money-suggested.pending-kin-work-copy-decline"
            : "web.money-suggested.failed-keep-problem-key-row-key",
      ],
    },
  );
}
