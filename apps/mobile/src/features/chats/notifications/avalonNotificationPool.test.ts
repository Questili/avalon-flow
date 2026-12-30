import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonPushTopic } from "@t3tools/contracts/avalonPush";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { getMessages, initializeGT } from "gt-react-native/testing";
import { afterEach, expect, it, vi } from "vite-plus/test";

import de from "../../../i18n/translations/de.json";
import { foregroundNotificationBehavior } from "../../agent-awareness/foregroundNotificationBehavior";
import { createAvalonAnswerDelivery } from "./avalonAnswerDelivery";
import { createAvalonBadges } from "./avalonBadge";
import { AVALON_ANDROID_CHANNELS, AVALON_NOTIFICATION_CATEGORIES } from "./avalonCategories";
import { createAvalonNotificationPool } from "./avalonNotificationPool";
import { createAvalonNotificationResponses } from "./avalonNotificationResponses";
import {
  AVALON_DEFAULT_ACTION_IDENTIFIER,
  avalonIncomingSettled,
  avalonNotificationRoute,
  avalonWithdrawal,
  avalonWithdrawnIds,
  watchAvalonChat,
} from "./avalonPushPayload";

const scope = { environmentId: EnvironmentId.make("env"), orgId: AvalonOrgId.make("org") };
const path = "/kin/env/org/chats/group";
const topic = "q:ask" as AvalonPushTopic;
function note(version: number | undefined, data = {}, identifier = "shared") {
  return {
    date: 1770000000,
    request: {
      identifier,
      trigger: null,
      content: {
        title: "Question",
        body: "When?",
        sound: null,
        subtitle: null,
        badge: null,
        categoryIdentifier: "kin.choice",
        launchImageName: null,
        threadIdentifier: null,
        attachments: [],
        data: { kin: 1, orgId: "org", deepLink: path, topic, version, ...data },
      },
    },
  };
}
const answer = (version: number) => ({
  current: [{ topic, version }],
  remove: [],
  unknown: [],
  badgeVersion: version,
  badge: 0,
});
const flush = () => vi.advanceTimersByTimeAsync(0);
afterEach(() => {
  vi.useRealTimers();
});

it("suppresses only the exact foreground Avalon conversation, until blur", () => {
  const blur = watchAvalonChat(scope.environmentId, scope.orgId, AvalonChatId.make("group"));
  try {
    expect(foregroundNotificationBehavior(note(1), null).shouldShowBanner).toBe(false);
    for (const data of [
      { deepLink: path + "/extra" },
      { deepLink: "/kin/env/org/chats/dm" },
      { deepLink: "/kin/env/other/chats/group", orgId: "other" },
      { deepLink: "/kin/other/org/chats/group" },
      { deepLink: "/kin/env/org/bell" },
    ])
      expect(foregroundNotificationBehavior(note(1, data), null).shouldShowBanner).toBe(true);
  } finally {
    blur();
  }
  expect(foregroundNotificationBehavior(note(1), null).shouldShowBanner).toBe(true);
  expect(foregroundNotificationBehavior(note(1), path + "?message=old").shouldShowBanner).toBe(
    false,
  );
});

it("heals a failed pass, a Bell change with the same count and a reconnect without another inbox event", async () => {
  vi.useFakeTimers();
  const tray = new Map([["shared", note(1)]]);
  const answers = [null, answer(2), answer(3), answer(4)];
  const connect = () => {
    const pool = createAvalonNotificationPool({
      ...scope,
      badges: null,
      list: async () => [...tray.values()],
      dismiss: async (id) => {
        tray.delete(id);
      },
      ask: async () => answers.shift() ?? null,
    });
    pool.bellChanged(0);
    pool.connect();
    return pool;
  };
  const first = connect();
  await flush();
  expect(tray.size).toBe(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(tray.size).toBe(0);
  tray.set("shared", note(2));
  first.bellChanged(0);
  await flush();
  expect(tray.size).toBe(0);
  first.stop();
  tray.set("shared", note(3));
  const second = connect();
  await flush();
  expect(tray.size).toBe(0);
  second.stop();
});

it("pages 201 topics and re-lists before dismissing a replaced native identifier", async () => {
  vi.useFakeTimers();
  const tray = new Map<string, unknown>();
  for (let i = 0; i < 201; i++) tray.set(String(i), note(1, { topic: "c:" + i }, String(i)));
  const pages: number[] = [];
  const pool = createAvalonNotificationPool({
    ...scope,
    badges: null,
    list: async () => [...tray.values()],
    dismiss: async (id) => {
      tray.delete(id);
    },
    ask: async ({ topics }) => {
      pages.push(topics.length);
      if (pages.length === 1) tray.set("0", note(2, { topic: "c:0" }, "0"));
      return { badge: 0, remove: topics.map((topic) => ({ topic, version: 1 })), unknown: [] };
    },
  });
  pool.connect();
  await flush();
  expect(pages).toEqual([200, 1]);
  expect([...tray.keys()]).toEqual(["0"]);
  pool.stop();
});

it("keeps silent badge order across wakes, accepts a restored host and protects newer in-flight pushes", async () => {
  vi.useFakeTimers();
  const counts: number[] = [];
  let file: string | null = null;
  const wake = () =>
    createAvalonBadges(
      {
        load: async () => file,
        save: async (data) => {
          file = data;
        },
      },
      async (count) => {
        counts.push(count);
        return true;
      },
    );
  const silent = (badgeVersion: number, badge: number) => {
    const push = avalonWithdrawal({
      data: {
        dataString: JSON.stringify({ kin: 1, orgId: "org", deepLink: path, badge, badgeVersion }),
      },
    })!;
    return { badge: push.badge!, badgeVersion: push.badgeVersion };
  };
  await wake().apply(scope, silent(3, 2));
  // iOS set the badge to 1 while JS was asleep. An older silent push must not clear it,
  // even after the user dismisses that alert and JS restarts.
  counts.push(1);
  const presented = [
    note(2, { badgeVersion: 5 }),
    note(1, { badgeVersion: 4 }),
    note(1, { badgeVersion: 99, orgId: "other", deepLink: "/kin/env/other/bell" }),
    note(1, { badgeVersion: 99, deepLink: "/kin/another/org/bell" }),
  ];
  await wake().apply(scope, silent(4, 0), { presented });
  await wake().apply(scope, silent(4, 0), { presented: [] });
  expect(counts).toEqual([2, 1]);
  counts.length = 0;
  await wake().apply(scope, silent(50, 7), { presented });
  const badges = wake();
  await badges.apply(scope, silent(49, 9));
  expect(counts).toEqual([7]);
  const pool = createAvalonNotificationPool({
    ...scope,
    badges,
    list: async () => [],
    dismiss: async () => {},
    ask: async () => ({ ...answer(2), badge: 1 }),
  });
  pool.connect();
  await flush();
  await badges.apply(scope, silent(1, 4));
  const checkpoint = await badges.checkpoint(scope);
  await badges.apply(scope, silent(4, 2));
  await badges.apply(scope, silent(3, 5), { checkpoint, current: () => true });
  expect(counts).toEqual([7, 1, 2]);
  await badges.apply({ ...scope, orgId: AvalonOrgId.make("other") }, silent(1, 8));
  await badges.forget(scope.environmentId, true);
  await badges.apply(scope, silent(1, 3));
  expect(counts).toEqual([7, 1, 2, 8, 0, 3]);
  pool.stop();
});

it("keeps legacy alerts and live versions but opens a superseded question without its anchor or action", async () => {
  const tap = (
    version: number | undefined,
    identifier?: string,
    actionIdentifier = "answer_1",
  ) => ({
    actionIdentifier,
    notification: note(
      version,
      {
        chatId: "group",
        widgetId: "question",
        revision: 1,
        choices: ["yes", "no"],
        subject: { _tag: "message", messageId: "anchor" },
      },
      identifier,
    ),
  });
  const settled = (version: number | undefined) =>
    avalonIncomingSettled(tap(version).notification, scope.environmentId, async () => answer(2));
  expect(await settled(undefined)).toBe(false);
  expect(
    avalonWithdrawnIds([note(undefined, {}, "legacy"), note(3)], scope, [{ topic, version: 2 }]),
  ).toEqual(["legacy"]);
  expect(await settled(2)).toBe(false);
  expect(await settled(3)).toBe(false);
  expect(await settled(1)).toBe(true);
  const first = avalonNotificationRoute(tap(1), true)!;
  expect(first).toMatchObject({ paths: [path], act: null });
  const current = avalonNotificationRoute(tap(2))!;
  expect(current.paths).toEqual([path + "?message=anchor"]);
  expect(current.responseKey).not.toBe(first.responseKey);
  expect(current.responseKey).not.toBe(
    avalonNotificationRoute(tap(2, "shared", "answer_2"))?.responseKey,
  );
  expect(current.act?.clientActionId).toBeDefined();
  expect(avalonNotificationRoute(tap(2, "redelivered"))).toEqual(current);
  const original = avalonNotificationRoute(tap(1))!;
  const recycled = tap(1);
  recycled.notification.date += 8 * 24 * 60 * 60;
  const later = avalonNotificationRoute(recycled)!;
  expect(later.responseKey).not.toBe(original.responseKey);
  expect(later.act?.clientActionId).toBe(original.act?.clientActionId);
  expect(
    avalonNotificationRoute(
      {
        notification: note(1, {
          deepLink: "/kin/env/org/bell",
          landing: { _tag: "bell", to: { _tag: "space", space: "clinic" } },
        }),
      },
      true,
    )?.paths,
  ).toEqual(["/kin/env/org/bell"]);
});

it("saves a tapped answer before navigation is ready and only the latest tap can open a destination", async () => {
  vi.useFakeTimers();
  let saved: string | null = null;
  const answers = createAvalonAnswerDelivery({
    registry: AtomRegistry.make(),
    storage: {
      load: async () => saved,
      save: async (data) => {
        saved = data;
      },
    },
    host: () => scope.environmentId,
    ready: () => false,
    act: async () => ({ _tag: "offline" }),
    tell: () => {},
    isForeground: () => false,
  });
  const ready: Array<() => void> = [];
  const opened: string[] = [];
  const first = Promise.withResolvers<boolean>();
  const results = [first.promise, Promise.resolve(false), Promise.resolve(true)];
  const responses = createAvalonNotificationResponses({
    post: answers.post,
    whenReady: (open) => ready.push(open),
    settled: () => results.shift()!,
    navigate: (paths) => opened.push(...paths),
  });
  const tap = (version: number) =>
    responses.handleResponse({
      actionIdentifier: version === 1 ? "answer_1" : AVALON_DEFAULT_ACTION_IDENTIFIER,
      notification: note(version, {
        chatId: "group",
        widgetId: "question",
        revision: version,
        choices: ["yes", "no"],
        subject: { _tag: "message", messageId: "anchor" + version },
      }),
    });
  tap(1);
  tap(1);
  await flush();
  expect(JSON.parse(saved!)).toMatchObject({
    answers: [
      { environmentId: "env", chatId: "group", input: { widgetId: "question", value: "yes" } },
    ],
  });
  expect(ready).toHaveLength(1);
  ready.shift()!();
  await flush();
  expect(opened).toEqual([]);
  tap(2);
  ready.shift()!();
  await flush();
  first.resolve(false);
  await flush();
  expect(opened).toEqual([path + "?message=anchor2"]);
  tap(3);
  ready.shift()!();
  await flush();
  expect(opened).toEqual([path + "?message=anchor2", path]);
  responses.dispose();
});

it("resolves native channel and action text without enabling locked or background answers", async () => {
  initializeGT({ defaultLocale: "en", locale: "de", translations: { de } });
  try {
    const m = await getMessages();
    const channel = AVALON_ANDROID_CHANNELS["kin.messages"];
    expect([m(channel.name), m(channel.description)]).toEqual([
      "Nachrichten",
      "Nachrichten und Neuigkeiten in deinen Chats",
    ]);
    expect(
      AVALON_NOTIFICATION_CATEGORIES["kin.choice"].map((action) => m(action.buttonTitle)),
    ).toEqual(["Antwort 1", "Antwort 2"]);
    for (const actions of Object.values(AVALON_NOTIFICATION_CATEGORIES))
      for (const action of actions)
        expect(action.options).toMatchObject({
          opensAppToForeground: true,
          isAuthenticationRequired: true,
        });
  } finally {
    initializeGT({ defaultLocale: "en" });
  }
});
