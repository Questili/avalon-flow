import { fixture, phoneOrg } from "../read-states.ts";

export default fixture({
  id: "work.one-list.gone",
  title: "A list link names a list that isn't there",
  covers: ["web.one-list.notice-kin-lists-listgone"],
  as: "owner",
  open: { web: "list/studio-supply-orders", phone: `${phoneOrg}/lists/studio-supply-orders` },
  marker: { text: "This list isn't here" },
});
