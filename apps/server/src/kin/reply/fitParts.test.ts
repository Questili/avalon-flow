import { assert, it } from "@effect/vitest";

import { fitParts } from "./fitParts.ts";

const MAX = 100;
const joined = (parts: ReadonlyArray<string>) => parts.join("");

it("splits after a paragraph before a line, a sentence or a space", () => {
  const first = `${"Alpha beta. ".repeat(5)}\n\n`;
  const text = `${first}${"Gamma delta epsilon. ".repeat(6)}`;
  const parts = fitParts(text, MAX);
  assert.strictEqual(parts[0], first);
  assert.strictEqual(joined(parts), text);
});

it("splits after a sentence, never inside a word, when a paragraph runs past the limit", () => {
  const text = `${"One two three four. ".repeat(4)}Five six seven eight nine ten eleven twelve.`;
  const parts = fitParts(text, MAX);
  assert.strictEqual(parts[0], "One two three four. ".repeat(4));
  assert.strictEqual(joined(parts), text);
  const words = "lorem ".repeat(40);
  for (const part of fitParts(words, MAX)) assert.match(part, /^(lorem )+$/);
});

it("keeps a code block and a link whole, even past the limit", () => {
  const code = `\`\`\`ts\n${"const a = 1;\n".repeat(12)}\`\`\``;
  const text = `Before the code.\n\n${code}\n\nAfter it.`;
  const parts = fitParts(text, MAX);
  assert.isTrue(parts.some((part) => part.includes(code)));
  assert.strictEqual(joined(parts), text);
  const link = `[the invented quarterly report for the venue](https://example.com/${"a".repeat(40)})`;
  const linked = `${"Word ".repeat(15)}${link} and more words after.`;
  const split = fitParts(linked, MAX);
  assert.isTrue(split.some((part) => part.includes(link)));
  assert.strictEqual(joined(split), linked);
});

it("keeps a word longer than the limit whole", () => {
  const text = `${"a".repeat(250)} tail`;
  assert.deepStrictEqual(fitParts(text, MAX), [`${"a".repeat(250)} `, "tail"]);
  assert.deepStrictEqual(fitParts("b".repeat(250), MAX), ["b".repeat(250)]);
});
