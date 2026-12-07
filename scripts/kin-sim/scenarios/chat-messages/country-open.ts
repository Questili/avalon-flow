import { countryQuestion, countryScene } from "./country-fixtures.ts";
import { phone, web } from "./fixtures.ts";

export default countryScene("country-open", "Country question before an answer", {
  covers: [...web("card", "country.shown"), ...phone("card.country.open")],
  settle: { text: countryQuestion },
});
