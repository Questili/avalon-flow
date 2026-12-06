import { formatKinMoney, KIN_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";
import { fixture, rule, type Fixture } from "../read-states.ts";
import invoice from "./invoice.ts";

const partial = formatKinMoney(125_000, KIN_DEFAULT_HOME_CURRENCY, { cents: "always" });
const recordPartial = `Record ${partial} received`;
const decline = "This invoice changed before the payment could be recorded.";

export function payment(state: "form" | "invalid" | "saving" | "failed") {
  const steps: NonNullable<Fixture["steps"]>[number][] = [
    { do: "tap", target: "role:button:Record payment" },
  ];
  if (state !== "form") {
    const invalid = state === "invalid";
    steps.push(
      { do: "type", target: "role:textbox:Amount received", value: invalid ? "several" : "1250" },
      {
        do: "tap",
        target: invalid ? "role:button:Record payment" : `role:button:${recordPartial}`,
      },
    );
  }
  const amountError = "Enter the amount received, like 40,000 or 40000.50.";
  const scroll = {
    form: "Tax withheld",
    invalid: amountError,
    saving: `role:button:${recordPartial}`,
    failed: decline,
  }[state];
  steps.push({ do: "scroll", target: scroll });
  return fixture({
    id: `work.list-entry-sheet.payment-${state}`,
    title: `Issued invoice payment: ${state}`,
    as: invoice.as,
    open: invoice.open,
    steps,
    covers: {
      form: [
        "web.list-entry-sheet.variant-paying",
        "web.list-entry-sheet.variant-props-entry-takestds",
      ],
      invalid: ["web.list-entry-sheet.banner-error"],
      saving: [
        "web.list-entry-sheet.loading-busy",
        "web.list-entry-sheet.pending",
        "web.list-entry-sheet.pending-kin-work-copy-cancel",
      ],
      failed: ["web.list-entry-sheet.banner-error-2"],
    }[state],
    ...(state === "saving" || state === "failed"
      ? {
          rules: [
            rule(
              "kin.work.recordPayment",
              state === "saving"
                ? { kind: "hang" }
                : {
                    kind: "fail",
                    error: { _tag: "KinChatError", reason: "invalid_state", message: decline },
                  },
              { key: "INV-1" },
            ),
          ],
        }
      : {}),
    marker:
      state === "form"
        ? { text: "Tax withheld" }
        : state === "invalid"
          ? { text: amountError }
          : state === "saving"
            ? { button: recordPartial, disabled: true }
            : { text: decline },
  });
}
