import { failed, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-device-read-failed",
  title: "Team: could not read a teammate's signed-in devices",
  page: "team",
  covers: ["web.settings-team.role-removable-teammate-state-joined"],
  rules: [failed("kin.people.listDevices")],
  steps: [tap("Open Zoya Sheikh")],
  text: "Couldn't load devices",
});
