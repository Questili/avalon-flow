import { countryScene } from "./country-fixtures.ts";
import { phone } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

export default nativeOnly(
  countryScene("phone-country-picker", "Country picker open on the phone", {
    covers: phone("card.country.picker"),
    steps: [{ do: "tap", target: "Choose a country" }],
    settle: { text: "Country" },
  }),
  "On the country card, tap Choose a country. Leave the picker open without choosing.",
);
