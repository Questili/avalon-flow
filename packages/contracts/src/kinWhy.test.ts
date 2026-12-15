import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { KinWhyCode, KinWhyEntry, KinWhyHealthEntry, KinWhyPage, KinWhySubject } from "./kinWhy.ts";

const isCode = Schema.is(KinWhyCode);
const isSubject = Schema.is(KinWhySubject);

it("limits diagnostic rows to identifiers, classified reasons, times, counts and display names", () => {
  expect(Object.keys(KinWhyEntry.fields).toSorted()).toEqual([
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
  expect(Object.keys(KinWhyHealthEntry.fields).toSorted()).toEqual([
    "at",
    "code",
    "id",
    "kind",
    "limit",
    "mailbox",
    "personId",
    "personName",
    "providerId",
    "resetsAt",
    "total",
    "used",
  ]);
  expect(Object.keys(KinWhyPage.fields).toSorted()).toEqual(["entries", "next"]);
  const inventedPrivateText = "Private draft with raw provider and mailbox details.";
  expect(isCode(inventedPrivateText)).toBe(false);
  expect(isSubject(inventedPrivateText)).toBe(false);
});
