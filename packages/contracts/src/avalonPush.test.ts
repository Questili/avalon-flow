import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonActionId } from "./avalonApprovals.ts";
import { AvalonChatId, AvalonOrgId, AvalonWidgetId } from "./avalonChat.ts";
import {
  AvalonPushCategory,
  AvalonPushData,
  AvalonPushRegisterDeviceInput,
  AvalonPushSubject,
} from "./avalonPush.ts";

// The schemas as phones already in use decode them, from before `avalon.choice`.
const OldAvalonPushCategory = Schema.Literals([
  "avalon.approval",
  "avalon.deferral.confirmed",
  "avalon.deferral.heads_up",
  "avalon.message",
]);
const OldAvalonPushData = Schema.Struct({
  avalon: Schema.Literal(1),
  orgId: AvalonOrgId,
  chatId: Schema.optional(AvalonChatId),
  widgetId: Schema.optional(AvalonWidgetId),
  revision: Schema.optional(NonNegativeInt),
  pendingActionId: Schema.optional(AvalonActionId),
  cleared: Schema.optional(Schema.Literal(true)),
  subject: Schema.optional(AvalonPushSubject),
  deepLink: Schema.String.check(
    Schema.makeFilter((value: string) => /^\/avalon\/[A-Za-z0-9._~%/-]+$/.test(value), {
      expected: "a /avalon/ app path",
    }),
  ),
});

const isCategory = Schema.is(AvalonPushCategory);
const wasCategory = Schema.is(OldAvalonPushCategory);
const decodeOld = Schema.decodeUnknownSync(OldAvalonPushData);
const decode = Schema.decodeUnknownSync(AvalonPushData);

describe("a two-answer question's push", () => {
  const data = {
    avalon: 1,
    orgId: "org_01",
    chatId: "chat_dm",
    widgetId: "w_ask",
    revision: 1,
    choices: ["option-1", "option-2"],
    deepLink: "/avalon/env/org_01/chats/chat_dm",
  };

  it("is a plain banner, opening its chat, on a build that doesn't know it", () => {
    expect(isCategory("avalon.choice")).toBe(true);
    expect(wasCategory("avalon.choice")).toBe(false);
    expect(decodeOld(data)).toEqual({
      avalon: 1,
      orgId: "org_01",
      chatId: "chat_dm",
      widgetId: "w_ask",
      revision: 1,
      deepLink: "/avalon/env/org_01/chats/chat_dm",
    });
    expect(decode(data).choices).toEqual(["option-1", "option-2"]);
  });
});

describe("notification landings", () => {
  const oldData = {
    avalon: 1,
    orgId: "org_01",
    deepLink: "/avalon/env/org_01/work",
  };
  const roundTrip = Schema.encodeSync(AvalonPushData);

  it.each([
    { _tag: "chat", chatId: "chat_dm", messageId: "m_1" },
    {
      _tag: "record",
      recordKind: "task",
      key: "W-1",
      fallback: { chatId: "chat_dm", messageId: "m_1" },
    },
    { _tag: "record", recordKind: "deal", key: "D-1" },
    {
      _tag: "set",
      title: "Work updates",
      records: [
        { recordKind: "task", key: "W-1" },
        { recordKind: "project", key: "P-1" },
      ],
    },
    { _tag: "device", personId: "person_01", deviceId: "session_01" },
    { _tag: "notice", chatId: "chat_dm", messageId: "m_1" },
  ])("round-trips a $_tag landing and preserves the old route", (landing) => {
    const data = { ...oldData, landing };
    expect(roundTrip(decode(data))).toEqual(data);
    expect(decodeOld(data)).toEqual(oldData);
    expect(decode(oldData)).toEqual(oldData);
  });

  it("bounds the number of records in a set", () => {
    const landing = {
      _tag: "set",
      title: "Tasks",
      records: Array.from({ length: 50 }, (_, index) => ({
        recordKind: "task",
        key: `W-${index + 1}`,
      })),
    };
    expect(decode({ ...oldData, landing })).toMatchObject({ landing });
    expect(() =>
      decode({
        ...oldData,
        landing: { ...landing, records: [...landing.records, { recordKind: "task", key: "W-51" }] },
      }),
    ).toThrow();
  });
});

describe("registering a phone", () => {
  const decodeRegister = Schema.decodeUnknownExit(AvalonPushRegisterDeviceInput);
  const input = { orgId: "org_01", apsEnvironment: "production" };
  it.each([
    ["an iPhone's APNs token", "ios", "a".repeat(64), true],
    [
      "an Android phone's FCM token, in mixed case",
      "android",
      "dQw4w9WgXcQ:APA91bH-Mixed_Case-0123456789",
      true,
    ],
    ["a token with spaces", "android", "not a token at all, with spaces in it", false],
    ["a token too short to be either", "android", "abc:def", false],
    ["a platform Avalon can't reach", "windows", "a".repeat(64), false],
  ] as const)("%s", (_name, platform, token, ok) => {
    expect(decodeRegister({ ...input, platform, token })._tag).toBe(ok ? "Success" : "Failure");
  });
});
