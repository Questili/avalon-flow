import { formatKinMoney, KIN_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";
import { fixture, rule, type Fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import quote from "./quote.ts";

const amount = formatKinMoney(35_400_000, KIN_DEFAULT_HOME_CURRENCY, { cents: "always" });
const error = "Avalon Flow is unavailable.";

export function quoteEdit(state: "amount" | "saving" | "failed" | "no-amount" | "client-menu") {
  const steps: NonNullable<Fixture["steps"]>[number][] = [];
  if (state === "client-menu") {
    steps.push({
      do: "tap",
      target: 'css:[role="dialog"] button[aria-label*="Orbit Dental Care. Change"]',
    });
  } else if (state === "saving" || state === "failed") {
    steps.push(
      { do: "tap", target: 'css:[role="dialog"] button[aria-label^="Amount:"]' },
      { do: "type", target: "role:textbox:Amount", value: "350000" },
      { do: "tap", target: "role:button:Save" },
    );
  }
  const key = "QT-2";
  return fixture({
    id: `work.list-entry-sheet.quote-${state}`,
    title: `Quote entry: ${state}`,
    as: quote.as,
    open: quote.open,
    ...(state === "amount"
      ? {
          webStateProof: {
            kind: "ordinary-state",
            contrast: {
              route: "list/quotes?task=QT-1",
              ready: {
                target: "text:Lumen Grove booking app, fixed price",
                within: "role:dialog",
                scroll: true,
              },
            },
          } as const,
        }
      : {}),
    steps,
    covers: {
      amount: ["web.list-entry-sheet.variant-amountedit-null-candraft"],
      saving: [
        "web.entry-field-edit.pending",
        "web.entry-field-edit.pending-kin-lists-entry-save",
        "web.entry-field-edit.pending-2",
      ],
      failed: ["web.entry-field-edit.banner-error"],
      "no-amount": [
        "web.entry-field-edit.variant-props-shown-props-headline-add-props-label-tolowerca",
      ],
      "client-menu": ["web.entry-field-edit.menu", "web.list-entry-sheet.variant-picks"],
    }[state],
    ...(state === "no-amount"
      ? {
          setup: shapedAnswer("owner", "kin.work.get", { key }, { key }, (item) => {
            const { amount: _amount, ...rest } = item;
            return rest;
          }),
        }
      : {}),
    ...(state === "saving" || state === "failed"
      ? {
          rules: [
            rule(
              "kin.work.update",
              state === "saving"
                ? { kind: "hang" }
                : {
                    kind: "fail",
                    error: { _tag: "KinChatError", reason: "unavailable", message: error },
                  },
              { key },
            ),
          ],
        }
      : {}),
    marker:
      state === "client-menu"
        ? { text: "Lumen Grove Clinics" }
        : state === "amount"
          ? { button: `Amount: ${amount}. Edit` }
          : state === "no-amount"
            ? { text: "Add amount", inDialog: true }
            : state === "saving"
              ? { button: "Save", disabled: true }
              : { text: error },
  });
}
