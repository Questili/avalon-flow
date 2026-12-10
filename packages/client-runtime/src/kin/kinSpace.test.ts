import type { KinSpaceBody, KinSpaceField } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinProspectsHome, kinSpaceMorph, kinSpaceMorphs } from "./kinSpace.ts";

const fields: ReadonlyArray<KinSpaceField> = [
  { name: "title", label: "Deal", kind: "text", writes: false },
  { name: "stage", label: "Stage", kind: "choice", options: [], writes: true },
  { name: "value", label: "Value", kind: "money", writes: false },
];
const body: KinSpaceBody = {
  name: "Prospects",
  version: 1,
  pages: [
    {
      id: "home",
      blocks: [
        {
          type: "list",
          id: "pipeline",
          source: { list: "deals", where: [{ field: "stage", op: "not", value: "won" }] },
          layout: "rows",
          columns: ["title"],
          total: "value",
        },
      ],
    },
  ],
};

describe("kinSpaceMorph", () => {
  it("offers only the shapes the list's fields fit, never a calendar without a date", () => {
    expect(kinSpaceMorphs(fields)).toEqual(["rows", "table", "board", "figure"]);
  });

  it("is one set op that keeps the source and carries the grouping and total", () => {
    expect(kinSpaceMorph(body, "pipeline", "board", fields)).toEqual({
      op: "set",
      part: "pipeline",
      props: { type: "list", layout: "board", groupBy: "stage" },
    });
    expect(kinSpaceMorph(body, "pipeline", "figure", fields)).toEqual({
      op: "set",
      part: "pipeline",
      props: { type: "figure", agg: { op: "sum", field: "value" }, groupBy: null },
    });
    expect(kinSpaceMorph(body, "nope", "table", fields)).toBeNull();
  });
});

describe("where prospects live for a viewer", () => {
  it("is their Prospects space only while it is in their dock", () => {
    const prospects = { id: "prospects", name: "Prospects", rev: 0, mine: false, dock: true };
    expect(kinProspectsHome([prospects])).toBe(true);
    // Taken out of the dock, Clients lists them again.
    expect(kinProspectsHome([{ ...prospects, dock: false }])).toBe(false);
    // Not listed (no prospect or deal seen yet, or no Clients place), loading, or no spaces.
    expect(kinProspectsHome([{ ...prospects, id: "leads" }])).toBe(false);
    expect(kinProspectsHome([])).toBe(false);
    expect(kinProspectsHome(null)).toBe(false);
  });
});
