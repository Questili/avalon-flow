import { clientFixture } from "./client-fixtures.ts";
import { clientRoute, phoneClient, scene, scrollTo } from "./shared.ts";

export default scene("client-vendor-empty", {
  title: "A vendor with nothing owed to them",
  covers: ["phone.client.people-empty"],
  open: { web: clientRoute, phone: phoneClient },
  setup: clientFixture((page) => ({
    ...page,
    party: { ...page.party, kind: "vendor", name: "Quill Printworks" },
    weOwe: { records: [], total: 0 },
  })),
  steps: [scrollTo("Nothing to do for them right now.")],
  settle: "Nothing to do for them right now.",
});
