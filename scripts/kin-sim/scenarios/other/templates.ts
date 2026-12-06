import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = { web: "/kin?settings=company" };
const method = "kin.docs.recipes";
const title = "Winter catalogue invoice";

const recipe = replace(method, {
  recipes: [
    {
      name: "winter-catalogue-invoice",
      title,
      description: "Letterhead for the winter catalogue workshop.",
      inputs: [],
      outputs: ["invoice.pdf"],
      list: "invoices",
      numbered: true,
      sensitive: true,
      labelled: true,
      changedAt: "2026-12-01T10:00:00.000Z",
      changedBy: { _tag: "starter" },
      commit: "0000000000000000000000000000000000000001",
    },
  ],
});

export const templatesLoading = {
  id: "other.templates.loading",
  title: "Company templates: list has not answered",
  covers: ["web.templates.loading-state-tag-loading"],
  as: "owner",
  open,
  rules: [hang(method)],
  settle: { text: "Templates › Loading…" },
} satisfies SimScenario;

export const templateDetail = {
  id: "other.templates.private",
  title: "Company templates: a private invoice template",
  covers: [
    "web.templates.variant-template-labelled-template-alwaysprivate",
    "web.templates.variant-candefault-open-template-isdefault",
    "web.templates.variant-canpreview",
  ],
  as: "owner",
  open,
  rules: [recipe],
  steps: [{ do: "tap", target: `Open template: ${title}` }],
  settle: { text: "Preview" },
} satisfies SimScenario;

export const templatePreviewPending = {
  ...templateDetail,
  id: "other.templates.previewing",
  title: "Company templates: preview in progress",
  covers: ["web.templates.loading-kin-templates-previewing", "web.templates.pending"],
  rules: [recipe, hang("kin.docs.render")],
  steps: [...templateDetail.steps, { do: "tap", target: "Preview" }],
  settle: { text: "Making a preview…" },
} satisfies SimScenario;
