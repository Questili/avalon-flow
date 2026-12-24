import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import * as Avalon from "./avalonTriggers.ts";

const at = "2026-11-07T00:00:00.000Z";
const schedules = [
  { type: "once", runAt: at },
  { type: "fixed_time", timeOfDay: "03:00" },
  { type: "fixed_time", timeOfDay: "8:30", weekdays: [0, 6] },
  { type: "interval", everyMs: 60_000 },
];
const subjects = [
  { type: "deferral", itemId: "deferral-1", phase: "heads_up" },
  { type: "deferral", itemId: "deferral-1", phase: "due" },
  { type: "reminder", itemId: "reminder-1" },
  { type: "followup", itemId: "commitment-1", person: "person-1" },
  ...Avalon.AvalonRoutine.literals.map((routine) => ({ type: "routine", routine })),
  ...Avalon.AvalonWatchdog.literals.map((watchdog) => ({ type: "watchdog", watchdog })),
];
const trigger = {
  id: "trigger-1",
  orgId: "org-1",
  subject: subjects[0],
  schedule: schedules[0],
  timeZone: "Asia/Kolkata",
  enabled: true,
  nextRunAt: at,
  lastFireId: null,
  createdAt: at,
  updatedAt: at,
};
const fire = {
  fireId: "trigger-1:1794009600000",
  orgId: "org-1",
  dueAt: at,
  firedAt: at,
  lateByMs: 0,
  payload: { kind: "time", triggerId: "trigger-1", subject: subjects[0] },
};
const githubEvent = {
  orgId: "org-1",
  deliveryId: "github-delivery-1",
  event: "pull_request",
  action: "closed",
  repo: "owner/repo",
  number: 212,
  headSha: "abc123",
  sender: "owner",
  receivedAt: at,
  heldByRelay: false,
  bodyTruncated: false,
  payload: { action: "closed", pull_request: { merged: true } },
};
const settings = {
  orgId: "org-1",
  timeZone: "Asia/Kolkata",
  morningBrief: "08:30",
  eveningSummary: "18:30",
  dream: "03:00",
  fullRebuildWeekday: 0,
  ownerCheckWeekday: 1,
  ownerCheck: "09:00",
  quietHours: { from: "21:00", to: "08:00" },
};

type SchemaName = {
  [K in keyof typeof Avalon]: (typeof Avalon)[K] extends Schema.Top ? K : never;
}[keyof typeof Avalon];

const samples = {
  AvalonTimeZone: [Avalon.AvalonTimeZone, ["UTC", "Asia/Kolkata"]],
  AvalonTriggerId: [Avalon.AvalonTriggerId, ["trigger-1"]],
  AvalonTriggerFireId: [Avalon.AvalonTriggerFireId, [fire.fireId]],
  AvalonWebhookSourceId: [Avalon.AvalonWebhookSourceId, ["source-1"]],
  AvalonRoutine: [Avalon.AvalonRoutine, Avalon.AvalonRoutine.literals],
  AvalonWatchdog: [Avalon.AvalonWatchdog, Avalon.AvalonWatchdog.literals],
  AvalonTriggerSchedule: [Avalon.AvalonTriggerSchedule, schedules],
  AvalonTriggerSubject: [Avalon.AvalonTriggerSubject, subjects],
  AvalonTrigger: [
    Avalon.AvalonTrigger,
    [trigger, { ...trigger, enabled: false, nextRunAt: null, lastFireId: fire.fireId }],
  ],
  AvalonTriggerFired: [
    Avalon.AvalonTriggerFired,
    [
      fire,
      {
        ...fire,
        fireId: "gh:org-1:delivery-1",
        lateByMs: 36_000_000,
        payload: {
          kind: "github",
          sourceId: "source-1",
          scheduledTaskId: "scheduled-task-1",
          deliveryId: "delivery-1",
        },
      },
    ],
  ],
  AvalonGithubEvent: [
    Avalon.AvalonGithubEvent,
    [
      githubEvent,
      {
        ...githubEvent,
        event: "push",
        action: null,
        number: null,
        headSha: null,
        heldByRelay: true,
        bodyTruncated: true,
        payload: null,
      },
    ],
  ],
  AvalonTriggerSettings: [
    Avalon.AvalonTriggerSettings,
    [settings, { ...settings, timeZone: "UTC" }],
  ],
  AvalonOwnerTimeZoneGetInput: [Avalon.AvalonOwnerTimeZoneGetInput, [{ orgId: "org-1" }]],
  AvalonOwnerTimeZone: [Avalon.AvalonOwnerTimeZone, [{ orgId: "org-1", timeZone: "Asia/Kolkata" }]],
  AvalonOwnerTimeZoneRead: [
    Avalon.AvalonOwnerTimeZoneRead,
    [{ orgId: "org-1", timeZone: "Asia/Kolkata", fromHost: true }],
  ],
} satisfies Record<SchemaName, readonly [Schema.Codec<unknown>, ReadonlyArray<unknown>]>;

const rejections = [
  ...[
    "1",
    "2026-11-07",
    "Nov 7 2026",
    "2026-11-07 00:00",
    "2026-11-07T00:00:00",
    "2026-11-07T01:00:00.000+01:00",
    "2026-02-30T00:00:00.000Z",
  ].flatMap((invalid) => [
    ...["nextRunAt", "createdAt", "updatedAt"].map((field) => ({
      schema: Avalon.AvalonTrigger,
      value: { ...trigger, [field]: invalid },
    })),
    ...["dueAt", "firedAt"].map((field) => ({
      schema: Avalon.AvalonTriggerFired,
      value: { ...fire, [field]: invalid },
    })),
    { schema: Avalon.AvalonGithubEvent, value: { ...githubEvent, receivedAt: invalid } },
  ]),
  ...["", "  \n "].map((value) => ({ schema: Avalon.AvalonTriggerId, value })),
  ...[0, 59_999, 60_000.5].map((everyMs) => ({
    schema: Avalon.AvalonTriggerSchedule,
    value: { type: "interval", everyMs },
  })),
  ...[-1, 7, 1.5].map((weekday) => ({
    schema: Avalon.AvalonTriggerSchedule,
    value: { type: "fixed_time", timeOfDay: "03:00", weekdays: [weekday] },
  })),
  ...["24:00", "09:60", "9:0"].map((timeOfDay) => ({
    schema: Avalon.AvalonTriggerSchedule,
    value: { type: "fixed_time", timeOfDay },
  })),
  ...["", "next friday", "2026-11-13T09:00", "2026-02-30T09:00:00Z"].map((runAt) => ({
    schema: Avalon.AvalonTriggerSchedule,
    value: { type: "once", runAt },
  })),
  ...["", "Not/AZone", "+05:30"].flatMap((timeZone) => [
    { schema: Avalon.AvalonTrigger, value: { ...trigger, timeZone } },
    { schema: Avalon.AvalonTriggerSettings, value: { ...settings, timeZone } },
    { schema: Avalon.AvalonOwnerTimeZone, value: { orgId: "org-1", timeZone } },
  ]),
  { schema: Avalon.AvalonTriggerFired, value: { ...fire, fireId: "" } },
  { schema: Avalon.AvalonTrigger, value: { ...trigger, lastFireId: "" } },
  {
    schema: Avalon.AvalonTriggerFired,
    value: {
      ...fire,
      payload: {
        kind: "github",
        sourceId: "",
        scheduledTaskId: "scheduled-task-1",
        deliveryId: "delivery-1",
      },
    },
  },
  ...subjects
    .filter((subject) => "itemId" in subject)
    .map((subject) => ({
      schema: Avalon.AvalonTriggerSubject,
      value: { ...subject, itemId: "" },
    })),
  { schema: Avalon.AvalonRoutine, value: "weekly_check" },
  { schema: Avalon.AvalonWatchdog, value: "unknown" },
  { schema: Avalon.AvalonGithubEvent, value: { ...githubEvent, deliveryId: "" } },
  { schema: Avalon.AvalonTriggerSchedule, value: { type: "once" } },
  { schema: Avalon.AvalonTriggerSchedule, value: { type: "webhook" } },
  ...[-1, 0.5].map((lateByMs) => ({
    schema: Avalon.AvalonTriggerFired,
    value: { ...fire, lateByMs },
  })),
  {
    schema: Avalon.AvalonTriggerFired,
    value: { ...fire, payload: { kind: "github", sourceId: "source-1" } },
  },
  {
    schema: Avalon.AvalonTriggerSubject,
    value: { type: "followup", itemId: "commitment-1", person: " " },
  },
  ...[-1, 7, 1.5].flatMap((weekday) => [
    { schema: Avalon.AvalonTriggerSettings, value: { ...settings, fullRebuildWeekday: weekday } },
    { schema: Avalon.AvalonTriggerSettings, value: { ...settings, ownerCheckWeekday: weekday } },
  ]),
  {
    schema: Avalon.AvalonTriggerSettings,
    value: { ...settings, quietHours: { from: "21:00", to: "24:00" } },
  },
  ...[
    { schema: Avalon.AvalonTrigger, value: trigger },
    { schema: Avalon.AvalonTriggerFired, value: fire },
    { schema: Avalon.AvalonGithubEvent, value: githubEvent },
    { schema: Avalon.AvalonTriggerSettings, value: settings },
  ].map(({ schema, value: { orgId: _orgId, ...value } }) => ({ schema, value })),
];

describe("Avalon trigger contracts", () => {
  it.each(Object.entries(samples))("round-trips %s", (_name, [schema, values]) => {
    const decode = Schema.decodeUnknownSync(schema);
    const encode = Schema.encodeUnknownSync(schema);
    for (const wire of values) {
      const decoded = decode(wire);
      expect(encode(decoded)).toEqual(wire);
      expect(decode(encode(decoded))).toEqual(decoded);
    }
  });

  it.each(rejections)("rejects invalid trigger data %#", ({ schema, value }) => {
    expect(() => Schema.decodeUnknownSync(schema)(value)).toThrow();
  });
});
