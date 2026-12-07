import { KinWidgetId } from "@t3tools/contracts";
import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("card-fallback", "An undelivered card and a newer card type", {
  covers: [
    ...web("card", "missing.shown", "missing.widget-not-delivered", "unknown.shown"),
    ...phone("card.missing", "card.unknown"),
  ],
  messages: [
    {
      body: "Here are the finishing notes.",
      widgetId: KinWidgetId.make("sim-missing-finishing-notes"),
    },
    { body: "" },
  ],
  cards: [
    {
      row: 1,
      widget: {
        type: "future-finish-report",
        state: { text: "Foil samples are ready. The gloss version still needs a check." },
      },
    },
  ],
  settle: { text: "The gloss version still needs a check." },
});
