import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ useWindowDimensions: () => ({ fontScale: 1 }) }));

import { avalonWholeWords } from "./avalonTextGrows";

describe("avalonWholeWords", () => {
  it("gives each word its own line and lets it shrink once text grows", () => {
    expect(avalonWholeWords("  Tidewater   Freight invoices ", true)).toEqual({
      numberOfLines: 3,
      adjustsFontSizeToFit: true,
    });
    expect(avalonWholeWords("", true)).toEqual({ numberOfLines: 1, adjustsFontSizeToFit: true });
  });

  it("leaves the text alone at the default size", () => {
    expect(avalonWholeWords("Tidewater Freight", false)).toEqual({});
  });
});
