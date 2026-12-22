import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { AvalonWhyCode, AvalonWhyEntry, AvalonWhyPage, AvalonWhySubject } from "./schema.ts";

const isCode = Schema.is(AvalonWhyCode);
const isSubject = Schema.is(AvalonWhySubject);

it("limits diagnostic rows to identifiers, classified reasons, times, counts and display names", () => {
  expect(Object.keys(AvalonWhyEntry.fields).toSorted()).toEqual([
    "agentId",
    "agentName",
    "at",
    "attempts",
    "chatId",
    "code",
    "endedAt",
    "eventId",
    "httpStatus",
    "id",
    "kind",
    "messageId",
    "personId",
    "personName",
    "platform",
    "pushOutcome",
    "startedAt",
    "subject",
    "targetAgentId",
    "targetAgentName",
    "until",
    "wakeupId",
  ]);
  expect(Object.keys(AvalonWhyPage.fields).toSorted()).toEqual(["entries", "next"]);
  const inventedPrivateText = "Private draft with raw provider and mailbox details.";
  expect(isCode(inventedPrivateText)).toBe(false);
  expect(isSubject(inventedPrivateText)).toBe(false);
});
