import type { AvalonChoiceCardState } from "@t3tools/contracts/avalonChat";
import { expect, it } from "@effect/vitest";

import { avalonAskStandsAlone } from "./standsAlone.ts";

const ALONE = { files: 0, acts: false };
const buttons = [
  { id: "option-1", label: "Pay it", does: "answer" },
  { id: "option-2", label: "Hold", does: "answer" },
];
const blocks = { v: 1, show: [], ask: [], buttons };
const card = (more: object = {}) =>
  ({
    question: "Close the old account?",
    detail: null,
    options: buttons.map(({ id, label }) => ({ optionId: id, label })),
    blocks,
    answer: null,
    ...more,
  }) as unknown as AvalonChoiceCardState;

it("lets a card be answered away from it only when it is all its question", () => {
  expect(avalonAskStandsAlone(card(), ALONE)).toBe(true);
  expect(avalonAskStandsAlone(card({ blocks: undefined }), ALONE)).toBe(true);
  const words = { type: "words", id: "words", label: "Something else", fallback: "Reply" };
  expect(avalonAskStandsAlone(card({ blocks: { ...blocks, ask: [words] } }), ALONE)).toBe(true);
});

it.each([
  ["a detail", { detail: "Cost: ₹4,00,000, paid today" }],
  ["a detail that is an amount below zero", { detail: "-₹4,00,000" }],
  ["a question too long to show whole", { question: `${"Long ".repeat(50)}?` }],
  ["a picture", { image: { attachmentId: "logo", mimeType: "image/png" } }],
  ["a mail", { send: { action: "email" } }],
  ["a draft", { draft: "Dear Juniper" }],
  ["a list to pick from", { picks: { before: "", rows: [], after: "" } }],
  ["who it is asked for", { askedBy: "Zoya asks through Finance" }],
  ["what holds until then", { whileOpen: "Until someone chooses, nothing is sent." }],
  ["a field this rule doesn't know", { later: "₹4,00,000" }],
  ["an answer already", { answer: { optionId: "option-1" } }],
  [
    "a line to read",
    { blocks: { ...blocks, show: [{ type: "text", text: "₹4,00,000", fallback: "₹4,00,000" }] } },
  ],
  [
    "a value to check",
    { blocks: { ...blocks, ask: [{ type: "value", id: "v", label: "Code", fallback: "Code" }] } },
  ],
  [
    "an answer that does something",
    { blocks: { ...blocks, buttons: [{ ...buttons[0], line: "Pays ₹4,00,000" }, buttons[1]] } },
  ],
  ["blocks that can't be read", { blocks: { v: 1, show: "nothing", buttons: [] } }],
])("sends a card with %s to be answered whole", (_what, more) => {
  expect(avalonAskStandsAlone(card(more), ALONE)).toBe(false);
});

it("sends a card with files on its message, or whose answer acts, to be answered whole", () => {
  expect(avalonAskStandsAlone(card(), { files: 1, acts: false })).toBe(false);
  expect(avalonAskStandsAlone(card(), { files: 0, acts: true })).toBe(false);
});
