// oxlint-disable effecttsgo/global-date -- Fixtures build times relative to a fixed host and phone clock.
import {
  KinOrgId,
  KinPersonId,
  KinRecordId,
  kinSpaceNextDayAt,
  type KinRecord,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinHostNowMs } from "./kinNow.ts";
import { kinTaskLine } from "./kinTasksList.ts";
import { kinLateWords } from "./kinTaskRecord.ts";
import { kinWorkDueDays, kinWorkDueText, type KinWorkNames } from "./kinWork.ts";

const zone = "Asia/Kolkata";
// The host's day is 21 Dec while the phone still says 14 Dec (a slow clock, or `kv clock`).
const hostAt = Date.parse("2026-12-21T05:30:00.000Z");
const deviceAt = Date.parse("2026-12-14T05:30:00.000Z");
const rhea = { _tag: "person", personId: KinPersonId.make("ambermill-rhea") } as const;
const names: KinWorkNames = {
  people: new Map([[rhea.personId, "Rhea"]]),
  agents: new Map(),
  me: rhea.personId,
  owner: rhea.personId,
  zone,
};
/** An all-day due on `day`, ending at company midnight, flagged late as the host flags it. */
const due = (key: string, day: string): KinRecord => {
  const dueAt = new Date(kinSpaceNextDayAt(Date.parse(`${day}T12:00:00+05:30`), zone) - 1);
  return {
    recordId: KinRecordId.make(`rec-${key}`),
    orgId: KinOrgId.make("ambermill"),
    key,
    title: `Invented task ${key}`,
    state: "open",
    waitingOn: null,
    owner: rhea,
    category: null,
    side: "ours",
    dueAt: dueAt.toISOString(),
    dueAllDay: true,
    late: dueAt.getTime() < hostAt,
    confirmed: true,
    sensitive: false,
    working: false,
    pullRequest: null,
    rev: 1,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    closedAt: null,
  };
};

describe("kinHostNowMs", () => {
  it("keeps a Space's day until company midnight", () => {
    const dayEndsAt = kinSpaceNextDayAt(hostAt, zone);
    expect(kinHostNowMs(deviceAt, { dayEndsAt })).toBe(dayEndsAt - 1);
    expect(kinHostNowMs(deviceAt, { dayEndsAt, asOf: new Date(deviceAt).toISOString() })).toBe(
      dayEndsAt - 1,
    );
  });

  it("takes Work's asOf only once it is past the device's clock", () => {
    expect(kinHostNowMs(deviceAt, { asOf: new Date(hostAt).toISOString() })).toBe(hostAt);
    // A stale asOf (read before midnight, say) never pulls the day back.
    expect(kinHostNowMs(hostAt, { asOf: new Date(deviceAt).toISOString() })).toBe(hostAt);
  });

  it.each([null, undefined, {}, { asOf: null }, { asOf: "not a time" }])(
    "reads the device's clock without a host clock (%j)",
    (host) => {
      expect(kinHostNowMs(deviceAt, host)).toBe(deviceAt);
    },
  );
});

describe("one day for Spaces, Tasks rows and the task page", () => {
  const spaceNow = new Date(kinHostNowMs(deviceAt, { dayEndsAt: kinSpaceNextDayAt(hostAt, zone) }));
  const workNow = new Date(kinHostNowMs(deviceAt, { asOf: new Date(hostAt).toISOString() }));
  const deviceNow = new Date(deviceAt);

  it.each([
    ["W-7", "2026-12-11", "10 days late", "3 days late"],
    ["W-9", "2026-12-14", "7 days late", "Late"],
  ])("%s due %s says %s everywhere", (key, day, words, deviceWords) => {
    const record = due(key, day);
    expect(record.late).toBe(true);
    // A Space row counts days late from the Space's day (`ListTaskRows`).
    const spaceDays = kinWorkDueDays(record, names, spaceNow);
    expect(spaceDays).toBeLessThan(0);
    expect(kinLateWords(record, names, spaceNow)).toBe(words);
    // The Tasks row and the task page's chip count from Work's clock.
    expect(kinTaskLine(record, names, workNow).lead).toEqual({ text: words, tone: "late" });
    expect(kinLateWords(record, names, workNow)).toBe(words);
    expect(kinWorkDueDays(record, names, workNow)).toBe(spaceDays);
    expect(kinWorkDueText(record, names, workNow)).toBe(kinWorkDueText(record, names, spaceNow));
    // What the phone said on its own clock before.
    expect(kinLateWords(record, names, deviceNow)).toBe(deviceWords);
  });
});
