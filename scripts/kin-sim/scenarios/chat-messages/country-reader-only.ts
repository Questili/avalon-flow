import { countryQuestion, countryScene } from "./country-fixtures.ts";
import { phone } from "./fixtures.ts";

export default countryScene(
  "country-reader-only",
  "A teammate reads but cannot answer the country question",
  {
    as: "teammate",
    covers: phone("card.country.cant-act"),
    steps: [{ do: "wait", target: countryQuestion }],
    settle: { text: "This browser can't answer here" },
  },
);
