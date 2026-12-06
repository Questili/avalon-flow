import { fixture, phoneOrg, rule } from "../read-states.ts";

export default fixture({
  id: "work.one-list.loading",
  title: "One list waits for its definition",
  covers: ["web.one-list.loading"],
  as: "owner",
  open: { web: "list/quotes", phone: `${phoneOrg}/lists/quotes` },
  rules: [rule("kin.work.lists", { kind: "hang" })],
  marker: { status: "Loading list" },
});
