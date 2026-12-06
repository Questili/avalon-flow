import { hang, scene, tap } from "./fixtures.ts";
import { quoteShape } from "./invoice-fixtures.ts";

const actions = {
  send: {
    method: "kin.work.issue",
    button: "Mark sent",
    covers: ["variant-can-send-allowed-issue", "pending-kin-quotes-send"],
  },
  accept: {
    method: "kin.work.update",
    button: "Mark accepted",
    covers: ["role-can-accept-props-canchange", "pending-kin-quotes-accept"],
  },
  decline: {
    method: "kin.work.void",
    button: "Mark declined",
    covers: ["status-can-decline-allowed-issue", "pending-kin-quotes-decline"],
  },
  unaccept: {
    method: "kin.work.update",
    button: "Not accepted",
    covers: ["role-can-unaccept-props-canchange", "pending-kin-quotes-unaccept"],
  },
  undecline: {
    method: "kin.work.unvoid",
    button: "Undo declined",
    covers: ["status-can-undecline-allowed-issue", "pending-kin-quotes-undecline"],
  },
} as const;

export function holdQuote(action: keyof typeof actions) {
  const { method, button, covers } = actions[action];
  const key = action === "unaccept" ? "QT-1" : "QT-2";
  const rule = hang(method, { key });
  return scene(
    `quote.${action}-pending`,
    `Quote: ${button} is waiting for the host`,
    `money?task=${key}`,
    button,
    {
      ...(action === "unaccept"
        ? { rules: [rule] }
        : { setup: quoteShape(action === "undecline" ? "declined" : "draft", rule) }),
      steps:
        action === "send"
          ? [tap(button), tap(`Mark this quote sent? › role:button:${button}`)]
          : [tap(button)],
      webProof: { witness: [{ target: `role:button:${button}`, disabled: true }] },
      phone: `Money → Quotes → ${key} → ${button}`,
      covers: covers.map((entry) => `web.invoice-actions-result.${entry}`),
    },
  );
}
