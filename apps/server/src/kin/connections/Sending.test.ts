import { assert, describe, it } from "@effect/vitest";

import { sendCard } from "./Sending.ts";

const callCard = (toolDescription: string) =>
  sendCard({
    clock: { zone: "UTC", locale: "en" } as never,
    service: "Ledgerly",
    account: null,
    tool: "create_invoice",
    toolDescription,
    prepared: { _tag: "call", args: { customer_id: "C-12" } },
  }).send;

describe("a connected tool's call card", () => {
  it("says what the tool does only in readable words", () => {
    assert.strictEqual(
      callCard("Creates a draft invoice. Then mails it.").does,
      "Creates a draft invoice.",
    );
    assert.strictEqual(callCard("​Creates‮ a draft invoice.").does, "Creates a draft invoice.");
    // A description of nothing readable says nothing, rather than a blank line.
    assert.notProperty(callCard("​⁦‮"), "does");
  });
});
