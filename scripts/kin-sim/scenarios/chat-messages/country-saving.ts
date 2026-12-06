import { countryMethod, countryQuestion, countryScene } from "./country-fixtures.ts";
import { hold, phone } from "./fixtures.ts";

export default countryScene("country-saving", "Country question with the answer still in flight", {
  covers: [
    "web.country-question-card.pending-kin-country-ask-notnow",
    "web.country-question-card.pending-kin-country-ask-save",
    ...phone("card.country.saving"),
  ],
  rules: [hold("country-answer-pending", countryMethod)],
  steps: [
    { do: "tap", target: "Use Canada?" },
    { do: "tap", target: "Not now" },
    { do: "wait", target: "busy:Not now" },
  ],
  settle: { text: countryQuestion },
});
