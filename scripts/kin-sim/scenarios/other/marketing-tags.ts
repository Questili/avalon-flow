import { replace } from "./list-variants.ts";
import type { SimScenario } from "./types.local.ts";

const open = {
  web: "/kin/$environmentId/$orgId/clients?client=C-1",
  phone: "Open Clients › Lumen Grove Clinics",
};
const title = "Winter print fair";
const tag = "print fair signups";
const rules = [
  replace("kin.work.marketing", {
    tags: [tag],
    cameFrom: [{ source: "campaign:P-1", label: title, campaign: true }],
  }),
];

export const marketingSourceBadge = {
  id: "other.marketing.source-badge",
  title: "Client editor: a selected source campaign becomes a badge",
  covers: ["web.came-from-marketing.badge-outline-kin-marketing-campaign"],
  as: "owner",
  open,
  rules,
  steps: [
    { do: "tap", target: "Edit" },
    { do: "tap", target: title },
  ],
  settle: { text: `Campaign: ${title}` },
} satisfies SimScenario;

export const marketingTag = {
  id: "other.marketing.contact-tag",
  title: "New contact: a selected tag becomes a removable badge",
  covers: ["web.came-from-marketing.badge-outline"],
  as: "owner",
  open,
  rules,
  steps: [
    { do: "tap", target: "Contacts" },
    { do: "tap", target: "Add contact" },
    { do: "tap", target: tag },
  ],
  settle: { text: `Remove tag ${tag}` },
} satisfies SimScenario;
