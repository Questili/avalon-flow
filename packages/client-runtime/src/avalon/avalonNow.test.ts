// oxlint-disable effecttsgo/global-date -- Fixtures build times relative to a fixed host and phone clock.
import {
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  avalonSpaceNextDayAt,
  type AvalonRecord,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonHostNowMs } from "./avalonNow.ts";
import { avalonTaskLine } from "./avalonTasksList.ts";
import { avalonLateWords } from "./avalonTaskRecord.ts";
import { avalonWorkDueDays, avalonWorkDueText, type AvalonWorkNames } from "./avalonWork.ts";

const zone = "Asia/Kolkata";
// The host's day is 21 Dec while the phone still says 14 Dec (a slow clock, or `kv clock`).
const hostAt = Date.parse("2026-12-21T05:30:00.000Z");
const deviceAt = Date.parse("2026-12-14T05:30:00.000Z");
const rhea = { _tag: "person", personId: AvalonPersonId.make("ambermill-rhea") } as const;
const names: AvalonWorkNames = {
  people: new Map([[rhea.personId, "Rhea"]]),
  agents: new Map(),
  me: rhea.personId,
  owner: rhea.personId,
  zone,
};
/** An all-day due on `day`, ending at company midnight, flagged late as the host flags it. */
const due = (key: string, day: string): AvalonRecord => {
  const dueAt = new Date(avalonSpaceNextDayAt(Date.parse(`${day}T12:00:00+05:30`), zone) - 1);
  return {
    recordId: AvalonRecordId.make(`rec-${key}`),
    orgId: AvalonOrgId.make("ambermill"),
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

describe("avalonHostNowMs", () => {
  it("keeps a Space's day until company midnight", () => {
    const dayEndsAt = avalonSpaceNextDayAt(hostAt, zone);
    expect(avalonHostNowMs(deviceAt, { dayEndsAt })).toBe(dayEndsAt - 1);
    expect(avalonHostNowMs(deviceAt, { dayEndsAt, asOf: new Date(deviceAt).toISOString() })).toBe(
      dayEndsAt - 1,
    );
  });

  it("takes Work's asOf only once it is past the device's clock", () => {
    expect(avalonHostNowMs(deviceAt, { asOf: new Date(hostAt).toISOString() })).toBe(hostAt);
    // A stale asOf (read before midnight, say) never pulls the day back.
    expect(avalonHostNowMs(hostAt, { asOf: new Date(deviceAt).toISOString() })).toBe(hostAt);
  });

  it.each([null, undefined, {}, { asOf: null }, { asOf: "not a time" }])(
    "reads the device's clock without a host clock (%j)",
    (host) => {
      expect(avalonHostNowMs(deviceAt, host)).toBe(deviceAt);
    },
  );
});

describe("one day for Spaces, Tasks rows and the task page", () => {
  const spaceNow = new Date(
    avalonHostNowMs(deviceAt, { dayEndsAt: avalonSpaceNextDayAt(hostAt, zone) }),
  );
  const workNow = new Date(avalonHostNowMs(deviceAt, { asOf: new Date(hostAt).toISOString() }));
  const deviceNow = new Date(deviceAt);

  it.each([
    ["W-7", "2026-12-11", "10 days late", "3 days late"],
    ["W-9", "2026-12-14", "7 days late", "Late"],
  ])("%s due %s says %s everywhere", (key, day, words, deviceWords) => {
    const record = due(key, day);
    expect(record.late).toBe(true);
    // A Space row counts days late from the Space's day (`ListTaskRows`).
    const spaceDays = avalonWorkDueDays(record, names, spaceNow);
    expect(spaceDays).toBeLessThan(0);
    expect(avalonLateWords(record, names, spaceNow)).toBe(words);
    // The Tasks row and the task page's chip count from Work's clock.
    expect(avalonTaskLine(record, names, workNow).lead).toEqual({ text: words, tone: "late" });
    expect(avalonLateWords(record, names, workNow)).toBe(words);
    expect(avalonWorkDueDays(record, names, workNow)).toBe(spaceDays);
    expect(avalonWorkDueText(record, names, workNow)).toBe(
      avalonWorkDueText(record, names, spaceNow),
    );
    // What the phone said on its own clock before.
    expect(avalonLateWords(record, names, deviceNow)).toBe(deviceWords);
  });
});
