import { replace } from "./list-variants.ts";
import { groupDialog } from "./new-group.ts";
import type { SimScenario } from "./types.local.ts";

export default {
  ...groupDialog,
  id: "other.new-group.empty",
  title: "New group: there are no available people or agents",
  covers: ["web.new-group-add-to-group-dialog.empty-leads-length-0-people-length-0"],
  rules: [
    replace("kin.leads.list", { leads: [] }),
    replace("kin.people.list", { people: [], joined: [] }),
  ],
  settle: { text: "No agents or people to add yet. You can make the group and add them later." },
} satisfies SimScenario;
