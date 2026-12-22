import { AvalonRecordKey } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonBilledName,
  avalonBillToFieldPatch,
  avalonBillToOffered,
  avalonUseClientInstead,
} from "./avalonBillTo.ts";

const cleared = {
  billToName: null,
  billToAddress: null,
  billToTaxNumber: null,
  billToPlace: null,
  billToEmail: null,
};

describe("an invoice or quote billed by name", () => {
  it("is offered by a host that says it takes a name, or whose invoices or quotes list has the field", () => {
    const field = (key: string) => ({ key }) as never;
    const withField = [{ list: "quotes", fields: [field("billToName")] }];
    const without = [{ list: "invoices", fields: [field("number"), field("file")] }];
    expect(avalonBillToOffered({ lists: [], billToByName: true })).toBe(true);
    expect(avalonBillToOffered({ lists: [] })).toBe(false);
    expect(avalonBillToOffered({ lists: without })).toBe(false);
    expect(avalonBillToOffered({ lists: without, billToByName: false })).toBe(false);
    expect(avalonBillToOffered({ lists: withField })).toBe(true);
    expect(
      avalonBillToOffered({ lists: [{ list: "expenses", fields: [field("billToName")] }] }),
    ).toBe(false);
  });

  it("clears every detail with the name, and gives a client in the same update", () => {
    expect(avalonBillToFieldPatch("billToName", "  ")).toEqual(cleared);
    expect(avalonBillToFieldPatch("billToName", null)).toEqual(cleared);
    expect(avalonBillToFieldPatch("billToName", "Asha Rao")).toEqual({ billToName: "Asha Rao" });
    expect(avalonBillToFieldPatch("billToEmail", " ")).toEqual({ billToEmail: null });
    const lumen = AvalonRecordKey.make("C-2");
    expect(avalonUseClientInstead(lumen)).toEqual({ party: lumen, fields: cleared });
  });

  it("names its client first, else the typed name", () => {
    expect(avalonBilledName({ party: { title: "Lumen" }, fields: { billToName: "Asha" } })).toBe(
      "Lumen",
    );
    expect(avalonBilledName({ fields: { billToName: " Asha Rao " } })).toBe("Asha Rao");
    expect(avalonBilledName({ fields: { billToName: " " } })).toBeNull();
  });
});
