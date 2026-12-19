import {
  KinChartCardState,
  KinChatError,
  KinChoiceCardState,
  KinMailRuleCardState,
  KIN_MAIL_RULE_CARD_TYPE,
  KinCountryCardState,
  KinDocCardState,
  KinDeferralCard,
  KinTaskCardState,
  KinOwnerCheckCard,
  KinVisualCardState,
  KinUiRef,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** An unplaced `kin_ui` figure's own card: its reference only, never changed after it posts. */
export const KIN_UI_CARD_TYPE = "ui";

const schemas = new Map<string, Schema.Codec<unknown>>([
  ["task", KinTaskCardState],
  ["owner_check", KinOwnerCheckCard],
  ["deferral", KinDeferralCard],
  ["country", KinCountryCardState],
  ["choice", KinChoiceCardState],
  [KIN_MAIL_RULE_CARD_TYPE, KinMailRuleCardState],
  ["doc", KinDocCardState],
  ["chart", KinChartCardState],
  ["visual", KinVisualCardState],
  [KIN_UI_CARD_TYPE, KinUiRef],
]);

export const validateState = Effect.fn("KinWidgetRegistry.validateState")(function* (
  type: string,
  state: unknown,
) {
  const schema = schemas.get(type);
  if (schema === undefined)
    return yield* new KinChatError({ reason: "invalid_state", message: "Unknown widget type." });
  return yield* Schema.decodeUnknownEffect(schema)(state).pipe(
    Effect.mapError(
      // oxlint-disable-next-line t3code/require-error-cause -- a schema error contains the widget’s private state and cannot travel over RPC.
      () => new KinChatError({ reason: "invalid_state", message: "Invalid widget state." }),
    ),
  );
});
