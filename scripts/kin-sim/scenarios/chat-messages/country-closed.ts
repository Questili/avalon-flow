import { countryScene } from "./country-fixtures.ts";
import { phone } from "./fixtures.ts";

export default countryScene("country-closed", "Country question after one person answered", {
  covers: phone("card.country.closed"),
  answered: { _tag: "chose", by: "Rhea Kapoor", country: "CA" },
  settle: { text: "Rhea Kapoor chose Canada." },
});
