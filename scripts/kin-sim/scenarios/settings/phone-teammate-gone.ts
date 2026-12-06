import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "teammate-gone",
  "Phone: valid teammate path with a missing person",
  "kin/{environmentId}/{orgId}/people/settings-missing-person",
  ["phone.teammate.gone"],
);
