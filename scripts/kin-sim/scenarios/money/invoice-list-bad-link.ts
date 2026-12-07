import { scene } from "./fixtures.ts";

export default scene(
  "list.invalid-link",
  "An invalid invoice list link",
  undefined,
  "This link doesn't open a list",
  {
    phone: "kin/:environmentId/:orgId/lists/INVALID",
    covers: ["phone.list.bad-link"],
  },
);
