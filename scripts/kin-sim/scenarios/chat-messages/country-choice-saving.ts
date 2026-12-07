import { countryMethod, countryQuestion, countryScene } from "./country-fixtures.ts";
import { hold } from "./fixtures.ts";

export default countryScene(
  "country-choice-saving",
  "Saving the selected country waits for the host",
  {
    covers: [
      "web.country-question-card.pending",
      "web.country-question-card.pending-kin-country-ask-save",
    ],
    rules: [hold("country-selection-hung", countryMethod)],
    steps: [
      { do: "tap", target: "Use Canada?" },
      { do: "tap", target: "Save" },
      { do: "wait", target: "busy:Save" },
    ],
    settle: { text: countryQuestion },
  },
);
