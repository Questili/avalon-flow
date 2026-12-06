import { otherWebProof } from "./proof-expectations.ts";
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

export const templateDefaultPending = {
  ...templateDetail,
  id: "other.templates.default-pending",
  webProof: otherWebProof("other.templates.default-pending"),
  title: "Company templates: choosing a default is in progress",
  covers: ["web.templates.pending-kin-templates-pickfor", "web.templates.pending-2"],
  rules: [recipe, hang("kin.docs.setDefaultRecipe")],
  steps: [...templateDetail.steps, { do: "tap", target: "Use for invoices" }],
  settle: { text: "Use for invoices" },
} satisfies SimScenario;

const changedRecipe = replace(method, {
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
      changedBy: { _tag: "owner", personId: "kin-default-owner" },
      commit: "0000000000000000000000000000000000000001",
    },
  ],
});

export const templateUndoPending = {
  ...templateDetail,
  id: "other.templates.undo-pending",
  webProof: otherWebProof("other.templates.undo-pending"),
  title: "Company templates: undo of the previous revision is in progress",
  covers: [
    "web.templates.pending-kin-templates-undo",
    "web.templates.variant-canundo-open-template-canundo",
  ],
  rules: [changedRecipe, hang("kin.docs.undoRecipe")],
  steps: [
    ...templateDetail.steps,
    { do: "tap", target: "Undo last change" },
    { do: "tap", target: "Undo this template's last change? › Undo last change" },
  ],
  settle: { text: "Undo last change" },
} satisfies SimScenario;
