import { rowCases } from "../web-row-cases.ts";

export default {
  ...rowCases["list-company-row"].scenario,
  webStateProof: {
    kind: "ordinary-state",
    contrast: { route: "/kin", ready: { target: "text:Chief of staff", scroll: true } },
  },
} as const;
