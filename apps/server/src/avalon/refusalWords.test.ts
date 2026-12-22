import { expect, it } from "@effect/vitest";

import { REFUSAL_WORDS } from "./refusalWords.ts";

it("keeps shared Avalon refusals byte-identical", () => {
  expect(REFUSAL_WORDS).toEqual({
    paused: "Avalon Flow is paused by the owner, so nothing new is made until they resume it.",
    ownerOnlyWork: "Only an owner can do that in Work.",
    ownerOnly: "Only an owner can do that.",
    manageConnections: "Only an owner manages connections.",
    confirmSend: "Only an owner confirms what Avalon Flow sends, so nothing was sent.",
    confirmPayment: "Only an owner, or a teammate who keeps the books, confirms money received.",
    shareItem: "Only the owner lets the team know an item",
    askUnreadable: "That person can't read what this card shows; ask an owner instead.",
    cardChanged: "This card changed or was answered. Look at it again.",
    expenseOnly: "Only money out can be recorded as an expense.",
    unsupportedPhoto: "Avalon Flow can't read this kind of photo: add it as a JPEG or PNG.",
    billPageUncut: "Avalon Flow couldn't cut this page",
  });
});
