import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.company-country.no-match",
  title: "Company details: no country matches the typed query",
  covers: ["web.country-combobox.popover-kin-company-countrynomatch"],
  as: "owner",
  open: {
    web: "/kin?settings=company",
    phone: "Open Settings, Company details, then the Country picker",
  },
  steps: [
    { do: "tap", target: "Company › Edit" },
    { do: "type", target: "Country", value: "Ambermill imaginary archipelago" },
  ],
  settle: { text: "No country matches that." },
} satisfies SimScenario;
