import { describe, expect, it } from "vite-plus/test";

import { quoteMatches } from "./keeping.ts";

describe("quoteMatches", () => {
  const said = "Acme’s invoices go to billing@acme.example, not ops.\nThanks!";

  it.each([
    "Acme's invoices go to billing@acme.example",
    "ACME'S  INVOICES\tGO TO BILLING@ACME.EXAMPLE",
    "OK",
    "x".repeat(600),
  ])("matches the cited message's own words (%s)", (quote) => {
    const source = quote === "OK" ? "ok." : quote.length > 400 ? quote : said;
    expect(quoteMatches(quote, source)).toBe(true);
  });

  it("does not match paraphrases or words from another message", () => {
    expect(quoteMatches("Acme wants invoices sent to billing", said)).toBe(false);
    expect(quoteMatches("Dana signs for Acme", "Dana signs for Globex")).toBe(false);
  });

  it("does not match when quote or cited text is absent", () => {
    expect(quoteMatches(undefined, said)).toBe(false);
    expect(quoteMatches("Acme’s invoices", undefined)).toBe(false);
    expect(quoteMatches("   ", said)).toBe(false);
  });

  it("does not match a short fragment that is not the whole message", () => {
    expect(quoteMatches("Acme", said)).toBe(false);
  });
});
