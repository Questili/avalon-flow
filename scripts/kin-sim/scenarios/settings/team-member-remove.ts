import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-member-remove",
  title: "Teammate: removal asks before signing them out",
  page: "team",
  covers: ["web.settings-team.variant-removable", "phone.teammate.ready"],
  steps: [
    tap("Open Zoya Sheikh"),
    tap('css=[data-slot="kin-settings-row"]:has-text("Remove access") button:text-is("Remove")'),
  ],
  text: "Remove Zoya Sheikh's access?",
  phone: "Settings → Team → Zoya Sheikh",
});
