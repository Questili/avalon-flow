import { describe, expect, it } from "vite-plus/test";

import { QUOTE_MAX, quoteRefusal } from "./keeping.ts";

describe("quoteRefusal", () => {
  const said =
    "Hi Avalon Flow!  From now on,\nAcme’s invoices go to “billing@acme.example”, not Dana.";

  it.each([
    ["exact", "invoices go to “billing@acme.example”, not Dana"],
    ["folded case, spaces and quotes", 'ACME\'S INVOICES   go to "billing@acme.example"'],
    ["folded Unicode forms", "From now on, Acme’s invoices"],
    ["the whole of a short message", "OK"],
  ] as const)("keeps %s", (_, quote) => {
    expect(quoteRefusal(quote, quote === "OK" ? "ok." : said)).toBeUndefined();
  });

  it("refuses a paraphrase, a quote from another message, and no message at all", () => {
    expect(quoteRefusal("Acme wants invoices sent to billing", said)).toMatch(
      /isn't in the message/,
    );
    expect(quoteRefusal("Dana signs for Acme", "Dana signs for Globex")).toMatch(
      /isn't in the message/,
    );
    expect(quoteRefusal("Acme’s invoices", undefined)).toMatch(/no words to quote/);
  });

  it("refuses a quote too short to show anything, or too long", () => {
    expect(quoteRefusal("Acme", said)).toMatch(/too short/);
    expect(quoteRefusal("x".repeat(QUOTE_MAX + 1), "x".repeat(QUOTE_MAX + 1))).toMatch(
      /at most 400/,
    );
  });
});
