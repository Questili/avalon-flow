import { otherWebProof } from "./proof-expectations.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

export const brandEdit = {
  id: "other.company-brand.edit",
  title: "Company brand: edit the letterhead",
  covers: ["web.company-brand.variant-editing"],
  as: "owner",
  open: { web: "/kin?settings=company" },
  steps: [{ do: "tap", target: "Brand › Edit" }],
  settle: { text: "Edit brand" },
} satisfies SimScenario;

export const brandFonts = {
  ...brandEdit,
  id: "other.company-brand.fonts",
  title: "Company brand: available typefaces",
  covers: ["web.company-brand.popover-kin-brand-defaultfont"],
  steps: [...brandEdit.steps, { do: "tap", target: "Font" }],
  settle: { text: "Libertinus Serif" },
} satisfies SimScenario;

export const brandPending = {
  ...brandEdit,
  id: "other.company-brand.saving",
  webProof: otherWebProof("other.company-brand.saving"),
  title: "Company brand: save in progress",
  covers: [
    "web.company-brand.pending",
    "web.company-brand.pending-kin-brand-font",
    "web.company-brand.pending-kin-brand-fonts-find",
    "web.company-brand.pending-kin-brand-secondary",
  ],
  rules: [hang("kin.work.setCompanyProfile")],
  steps: [
    ...brandEdit.steps,
    { do: "type", target: "Second colour", value: "#415D54" },
    { do: "tap", target: "Save brand" },
  ],
  settle: { text: "Saving…" },
} satisfies SimScenario;
