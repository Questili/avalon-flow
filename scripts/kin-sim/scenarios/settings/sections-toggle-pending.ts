import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "sections-toggle-pending",
  title: "Sections: Money toggle is waiting for the host",
  page: "sections",
  covers: [
    "web.section-switch.pending",
    "web.section-switch.pending-2",
    "web.section-switch.variant-props-titled-name-id-money-id-clients",
  ],
  rules: [held("kin.shell.set")],
  steps: [tap("Money"), scroll('css=[role=switch][aria-label="Money"][aria-busy=true]')],
  phone: "Settings → Sections → turn Money off",
});
