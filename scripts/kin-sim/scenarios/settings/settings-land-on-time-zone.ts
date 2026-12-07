import { settings, scroll } from "./fixtures.ts";

export default settings({
  name: "settings-land-on-time-zone",
  title: "Settings: a found company time zone row is highlighted",
  page: "company&at=kin-time-zone",
  covers: [],
  steps: [scroll('css=[role="dialog"] [data-kin-setting-found]')],
});
