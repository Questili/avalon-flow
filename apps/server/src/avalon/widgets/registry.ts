import {
  AvalonChartCardState,
  AvalonChatError,
  AvalonChoiceCardState,
  AvalonMailRuleCardState,
  AVALON_MAIL_RULE_CARD_TYPE,
  AvalonCountryCardState,
  AvalonDocCardState,
  AvalonDeferralCard,
  AvalonTaskCardState,
  AvalonOwnerCheckCard,
  AvalonVisualCardState,
  AvalonUiRef,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** An unplaced `avalon_ui` figure's own card: its reference only, never changed after it posts. */
export const AVALON_UI_CARD_TYPE = "ui";

const schemas = new Map<string, Schema.Codec<unknown>>([
  ["task", AvalonTaskCardState],
  ["owner_check", AvalonOwnerCheckCard],
  ["deferral", AvalonDeferralCard],
  ["country", AvalonCountryCardState],
  ["choice", AvalonChoiceCardState],
  [AVALON_MAIL_RULE_CARD_TYPE, AvalonMailRuleCardState],
  ["doc", AvalonDocCardState],
  ["chart", AvalonChartCardState],
  ["visual", AvalonVisualCardState],
  [AVALON_UI_CARD_TYPE, AvalonUiRef],
]);

export const validateState = Effect.fn("AvalonWidgetRegistry.validateState")(function* (
  type: string,
  state: unknown,
) {
  const schema = schemas.get(type);
  if (schema === undefined)
    return yield* new AvalonChatError({ reason: "invalid_state", message: "Unknown widget type." });
  return yield* Schema.decodeUnknownEffect(schema)(state).pipe(
    Effect.mapError(
      // oxlint-disable-next-line t3code/require-error-cause -- a schema error contains the widget’s private state and cannot travel over RPC.
      () => new AvalonChatError({ reason: "invalid_state", message: "Invalid widget state." }),
    ),
  );
});
