import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { AvalonCacheDailyResult, avalonBytesText, avalonTroubleWords } from "./avalonHostCare.ts";

const at = (iso: string) => iso.slice(11, 16);
const since = "2026-11-30T10:00:00.000Z";

describe("avalonTroubleWords for stopped mailboxes", () => {
  it.each([
    [
      0,
      "Dispatch stopped being read at 10:00. New mail there isn't reaching Avalon Flow; signing it in again usually fixes it.",
    ],
    [
      1,
      "Dispatch and 1 other mailbox stopped being read at 10:00. New mail there isn't reaching Avalon Flow; signing them in again usually fixes it.",
    ],
    [
      2,
      "Dispatch and 2 other mailboxes stopped being read at 10:00. New mail there isn't reaching Avalon Flow; signing them in again usually fixes it.",
    ],
  ])("names the first mailbox and %i others", (more, what) => {
    expect(
      avalonTroubleWords(
        {
          cause: "connection",
          count: 0,
          agents: [],
          connection: { connectionId: "dispatch", name: "Dispatch", since, more },
        },
        at,
      ),
    ).toMatchObject({
      what,
      doing: null,
      actions: ["open_connection"],
      actionLabels: { open_connection: "Sign in again" },
    });
  });

  it("keeps the words and action for an existing agent-stopped connection", () => {
    expect(
      avalonTroubleWords(
        {
          cause: "connection",
          count: 1,
          agents: [{ name: "Finance" }],
          connection: { connectionId: "dispatch", name: "Dispatch" },
        },
        at,
      ),
    ).toEqual({
      what: "Dispatch needs signing in again, and Finance needed it.",
      doing: null,
      actions: ["open_connection"],
    });
  });
});

const OldResult = AvalonCacheDailyResult.mapFields(
  ({ byWake: _byWake, otherRoads: _otherRoads, ...rest }) => rest,
);
const decode = Schema.decodeUnknownSync(AvalonCacheDailyResult);
const encode = Schema.encodeSync(AvalonCacheDailyResult);
const decodeOld = Schema.decodeSync(OldResult);
const tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
const oldResult = {
  localDate: "2026-11-28",
  turns: 0,
  turnsWithoutUsage: 0,
  tokens,
  readShare: null,
  carried: 0,
  fresh: 0,
  freshByReason: {},
  turnBudgetUnits: 0,
  turnCostUsd: 0,
  costPerTurnUsd: null,
  upkeep: { count: 0, failedOrWithoutUsage: 0, tokens, budgetUnits: 0, costUsd: 0, byKind: [] },
};
const breakdown = {
  byWake: [
    { kind: "unknown", turns: 0, carried: 0, fresh: 0, postedNothing: 0, tokens, costUsd: 0 },
  ],
  otherRoads: [{ kind: "helpers", threads: 0, tokens, costUsd: 0 }],
} as const;

it("an old result without the new fields still decodes", () => {
  expect(decode(oldResult)).toStrictEqual(oldResult);
  expect(decode({ ...oldResult, ...breakdown })).toStrictEqual({ ...oldResult, ...breakdown });
});

it("an old client decodes the new server's result with the old shape", () => {
  const wire = encode({ ...oldResult, ...breakdown });
  expect(wire).toMatchObject(breakdown);
  expect(decodeOld(wire)).toStrictEqual(oldResult);
});

describe("avalonBytesText", () => {
  it.each([
    [14_000_000_000, "14 GB"],
    [1_200_000_000, "1.2 GB"],
    [340_000_000, "340 MB"],
    [999_000_000, "999 MB"],
    [1_000_000_000, "1.0 GB"],
  ])("%d bytes read as %s, as the computer's own storage screen counts", (bytes, text) => {
    expect(avalonBytesText(bytes)).toBe(text);
  });
});
