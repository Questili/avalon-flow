import { fixture, rule } from "../read-states.ts";
import { clientPage } from "../surfaces.ts";

export default fixture({
  id: "work.client-page.history-loading",
  title: "A client's history remains loading, independently of the record",
  as: "owner",
  covers: ["web.clients.loading-history-state-loading", "web.clients.loading"],
  open: clientPage.open,
  steps: [
    { do: "tap", target: "History" },
    { do: "scroll", target: "css:[aria-label='Loading history']" },
  ],
  rules: [rule("kin.work.history", { kind: "hang" }, { key: "C-1" })],
  marker: { status: "Loading history" },
});
