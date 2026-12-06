import { countryMethod, countryScene } from "./country-fixtures.ts";
import { chatError, phone } from "./fixtures.ts";

export default countryScene(
  "country-failed",
  "Country question when the server refuses an answer",
  {
    covers: [
      "web.country-question-card.failed-asyncresult-isfailure-result",
      ...phone("card.country.failed"),
    ],
    rules: [
      chatError(
        "country-answer-failed",
        countryMethod,
        "unavailable",
        "The country could not be saved. Try again.",
      ),
    ],
    steps: [{ do: "tap", target: "Not now" }],
    settle: { text: "Couldn't save the country." },
  },
);
