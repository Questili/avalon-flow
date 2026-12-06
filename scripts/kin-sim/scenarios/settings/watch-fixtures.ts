import type { KinWatchesLogResult } from "@t3tools/contracts";
import { answer } from "./fixtures.ts";

const recentDay = "2026-12-06";
const earlierDay = "2026-12-05";
const look = (index: number) =>
  ({
    lookId: `settings-paper-look-${index}`,
    at: `${earlierDay}T09:0${index}:00.000Z`,
    why: "routine",
    did: "nothing_new",
    outcome: "nothing_new",
    line: "The invented paper catalogue has not changed.",
    watchId: "settings-paper-watch",
    kind: "asked",
    about: `Paper edition ${index}`,
    recordKey: null,
  }) as const;

const emptyLog: KinWatchesLogResult = {
  day: recentDay,
  rows: [],
  earlier: null,
  nextLookAt: null,
  watching: 0,
};

export const noFollowUps = answer("kin.watches.followUps", { followUps: [] });
export const nothingChecked = answer("kin.watches.log", emptyLog);
export const yesterdayLog = [
  {
    ...answer("kin.watches.log", {
      ...emptyLog,
      day: earlierDay,
      watching: 1,
      rows: [
        {
          _tag: "folded",
          folded: {
            at: `${earlierDay}T09:04:00.000Z`,
            count: 4,
            looks: [look(4), look(3), look(2), look(1)],
          },
        },
      ],
    }),
    id: "fixture.settings.earlier-log",
    match: { method: "kin.watches.log", payloadContains: { day: earlierDay } },
  },
  answer("kin.watches.log", { ...emptyLog, watching: 1, earlier: earlierDay }),
] as const;
export const earlierLogRefused = [
  {
    id: "fixture.settings.earlier-log-refused",
    match: { method: "kin.watches.log", payloadContains: { day: earlierDay } },
    action: {
      kind: "fail",
      error: {
        _tag: "KinChatError",
        reason: "unavailable",
        message: "The earlier log did not load.",
      },
    },
  },
  yesterdayLog[1],
] as const;

export const followUpTitle = "Check that the paper catalogue was printed";
export const followUpListed = answer("kin.watches.followUps", {
  followUps: [
    {
      itemId: "settings-paper-follow-up",
      title: followUpTitle,
      dueAt: "2026-12-20T09:00:00.000Z",
      onDue: "remind",
      agent: { agentId: "settings-catalogue-agent", name: "Catalogue Desk" },
    },
  ],
});
