import { assert, it } from "@effect/vitest";

import { MINUTE_MS } from "../durations.ts";
import { cheaperStore, type StoredTurn } from "./promptStore.ts";
import { claudePromptCache } from "./turn/providers/claudePromptCache.ts";

const { prices } = claudePromptCache;
const DAY = 24 * 60;

/** One session a day; each number is the quiet minutes before the next turn of it. */
const days = (
  gaps: ReadonlyArray<ReadonlyArray<number>>,
  summarized = false,
): ReadonlyArray<StoredTurn> =>
  gaps.flatMap((quiet, day) => {
    let at = day * DAY;
    return [0, ...quiet].map((gap, turn) => {
      at += gap;
      return {
        session: `day-${day}`,
        startedAt: at * MINUTE_MS,
        lastRequestAt: at * MINUTE_MS,
        contextTokens: 30_000 + turn * 4_000,
        copy: false,
        summarizedAt: summarized && turn === quiet.length ? (at + 50) * MINUTE_MS : null,
      };
    });
  });

/** What the same turns cost on each store, priced request by request. */
const spent = (turns: ReadonlyArray<StoredTurn>, store: "short" | "hour") => {
  const lasts = store === "hour" ? 60 * MINUTE_MS : prices.shortMs;
  let cost = 0;
  let last: StoredTurn | undefined;
  for (const turn of turns) {
    const before = last?.session === turn.session ? last : undefined;
    const held = before !== undefined && turn.startedAt - before.lastRequestAt < lasts;
    const read = held ? before.contextTokens : 0;
    cost += read * prices.read + (turn.contextTokens - read) * prices[store];
    if (turn.summarizedAt !== null)
      cost += turn.contextTokens * (store === "hour" ? prices.read : prices.short);
    last = turn;
  }
  return cost;
};

it.each([
  ["one question a day", days([[], [], [], []]), "short"],
  [
    "quick back and forth",
    days([
      [1, 2, 1],
      [2, 1],
      [3, 1, 1],
    ]),
    "short",
  ],
  ["a reply after coffee, most days", days([[15], [20], [], [40]]), "hour"],
  ["a reply after coffee, now and then", days([[15], [], [], []]), "short"],
  ["long talks, each summarized once quiet", days([[2, 3], [1], [4, 1]], true), "hour"],
  ["back after the hour", days([[90], [120], [300]]), "short"],
] as const)("%s: the store it picks is the one that costs less", (_, turns, store) => {
  assert.strictEqual(cheaperStore(turns, prices), store);
  assert.strictEqual(spent(turns, "hour") < spent(turns, "short") ? "hour" : "short", store);
});

it("doesn't judge by two sessions", () => {
  assert.isUndefined(cheaperStore(days([[], []]), prices));
});
