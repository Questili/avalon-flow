import type { SimRule } from "../../types.ts";
import { detail, finished, list, longTitle, manyItems, reminder, row, title } from "./fixtures.ts";
import {
  fail,
  hang,
  itemPhone,
  itemWeb,
  listPhone,
  listWeb,
  moment,
  rule,
  scene,
  text,
} from "./shared.ts";

export const listMethod = "kin.scheduled.list";
export const itemMethod = "kin.scheduled.get";
export const openList = { web: listWeb, phone: listPhone };
export const openItem = { web: itemWeb, phone: itemPhone };

const loadTitle = { list: "Couldn't open Scheduled", item: "Couldn't open this item" };
const oldHost = "This host's Avalon Flow is older than Scheduled. Update it to see what's set.";

export const faults = {
  offline: {
    title: "the request failed to answer",
    action: { kind: "defect", message: "Scheduled request failed in the simulator" },
    words: "Check your connection to the server and try again.",
    retry: true,
    native: "offline",
  },
  refused: {
    title: "the host refused access",
    action: fail("", "not_allowed", "This schedule belongs to another studio.").action,
    words: "This schedule belongs to another studio.",
    retry: false,
    native: "not-allowed",
  },
  "refused-device": {
    title: "this device lacks permission",
    action: {
      kind: "fail",
      error: {
        _tag: "EnvironmentAuthorizationError",
        message: "This device lacks Scheduled access.",
        requiredScope: "kin:chat",
      },
    },
    words: "This device isn't allowed to do that.",
    retry: false,
    native: "device-refused",
  },
  gone: {
    title: "the item is gone",
    action: fail("", "not_found", "The studio removed this schedule.").action,
    words: "That isn't there any more.",
    retry: false,
    native: "gone",
  },
  changed: {
    title: "the answer changed",
    action: fail("", "conflict", "The schedule changed.").action,
    words:
      "This changed while you were looking at it. Here is the latest, so check it and try again.",
    retry: false,
    native: "conflict",
  },
  busy: {
    title: "the host is busy",
    action: fail("", "unavailable", "The schedule service is busy.").action,
    words: "Avalon Flow isn't answering right now. Try again in a moment.",
    retry: true,
    native: "busy",
  },
  invalid: {
    title: "the host found invalid details",
    action: fail("", "invalid_state", "Pick a time on a working day.").action,
    words: "Pick a time on a working day.",
    retry: false,
    native: "invalid",
  },
} satisfies Record<
  string,
  { title: string; action: SimRule["action"]; words: string; retry: boolean; native: string }
>;

export function readFailure(screen: "list" | "item", kind: keyof typeof faults) {
  const isList = screen === "list";
  const fault = faults[kind];
  const method = isList ? listMethod : itemMethod;
  const expected = fault.retry ? `${loadTitle[screen]}. ${fault.words}` : fault.words;
  return scene({
    id: `${screen}-${kind}`,
    title: `Scheduled ${screen}: ${fault.title}`,
    covers: [
      isList
        ? "web.scheduled.failed-asyncresult-isfailure-result-listed-null"
        : "web.scheduled.failed-detail-null-asyncresult-isfailure-result",
      `web.scheduled.failed-kin-scheduled-${isList ? "loadfailed" : "itemfailed"}.${kind}`,
      `phone.scheduled${isList ? "" : "-item"}.${screen}-failed-${fault.native}`,
    ],
    ...(isList || kind !== "gone" ? {} : { phoneSteps: [{ do: "tap", target: title }] }),
    rules: isList ? [rule(method, fault.action)] : [...list([row]), rule(method, fault.action)],
    open: isList ? openList : openItem,
    settle: text(expected),
    proof: { retry: fault.retry, ruleHit: method },
  });
}

export function olderHost() {
  return scene({
    id: "list-older-host",
    title: "Scheduled is unavailable on an older host",
    covers: [
      "web.scheduled.older-server-kin-scheduled-loadfailed",
      "web.scheduled.failed-asyncresult-isfailure-result-listed-null",
      "phone.scheduled.older-server",
    ],
    rules: [rule(listMethod, { kind: "defect", message: `Unknown request tag: ${listMethod}` })],
    open: openList,
    settle: text(oldHost),
    proof: { retry: false, ruleHit: listMethod },
  });
}

export function loading(screen: "list" | "item") {
  const isList = screen === "list";
  const method = isList ? listMethod : itemMethod;
  return scene({
    id: `${screen}-loading`,
    title: `Scheduled ${screen} waits for its first answer`,
    covers: isList
      ? ["web.scheduled.loading", "phone.scheduled.loading"]
      : [
          "web.scheduled.loading-2",
          "web.scheduled.sheet-kin-scheduled-title",
          "phone.scheduled-item.loading",
        ],
    rules: isList ? [hang(method)] : [...list([row]), hang(method)],
    open: isList ? openList : openItem,
    settle: moment,
    proof: {
      selector: `${isList ? "" : '[role="dialog"] '}[role="status"][aria-label="Scheduled"] [data-slot="skeleton"]`,
      retry: false,
      ruleHit: method,
    },
  });
}

export function listEmpty(everyone: boolean) {
  return scene({
    id: everyone ? "list-empty-everyone" : "list-empty",
    title: everyone ? "Nobody has an item in Everyone's" : "Mine has no scheduled items",
    covers: [
      "web.scheduled.empty",
      "web.scheduled.variant-offereveryone-listed-null",
      "phone.scheduled.empty",
    ],
    rules: list([], 0),
    open: everyone
      ? { web: "scheduled?scope=everyone", phone: `${listPhone}?scope=everyone` }
      : openList,
    settle: text(everyone ? "Nobody has anything scheduled" : "Nothing scheduled yet"),
    proof: everyone ? { roles: ["owner", "co-owner"] } : {},
  });
}

export function listOne() {
  return scene({
    id: "list-one",
    title: "One active agent run, with an allowance and no status badge",
    covers: [
      "web.scheduled.empty.one",
      "web.scheduled.loading-props-status-null",
      "web.scheduled.variant-offereveryone-listed-null",
      "phone.scheduled.upcoming",
    ],
    rules: [...list([row]), detail()],
    open: openList,
    settle: text(title),
    proof: { visible: ["3 of 12 agent runs used today", "Agent runs · Studio desk → Press room"] },
  });
}

export function listScopes() {
  return scene({
    id: "list-everyone",
    title: "Everyone's shows the setter beside each row and keeps your allowance",
    covers: [
      "web.scheduled.variant-offereveryone",
      "web.scheduled.variant-offereveryone-listed-null",
    ],
    rules: [...list([row]), detail()],
    open: { web: "scheduled?scope=everyone", phone: `${listPhone}?scope=everyone` },
    settle: text(title),
    proof: {
      roles: ["owner", "co-owner"],
      visible: ["Everyone's", "Mine", "Avery Finch · Agent runs · Studio desk → Press room"],
    },
  });
}

export function listReminders() {
  return scene({
    id: "list-reminders",
    title: "A one-off reminder and a finished reminder",
    covers: ["phone.scheduled.upcoming", "phone.scheduled.finished"],
    rules: list([row, reminder, finished]),
    open: openList,
    settle: text("Finished"),
    proof: { visible: [reminder.title, finished.title, "Just reminds · Studio desk → Press room"] },
  });
}

export function listStress() {
  return scene({
    id: "list-many",
    title: "240 long schedules with an exhausted allowance",
    covers: [
      "web.scheduled.empty.huge",
      "web.scheduled.badge-status-badge-props-status-tone",
      "phone.scheduled.huge",
    ],
    rules: list(manyItems, 12),
    open: openList,
    settle: text(`002 · ${longTitle}`),
    proof: { visible: ["12 of 12 agent runs used today"] },
  });
}

export function phoneOffline(screen: "list" | "item") {
  const isList = screen === "list";
  return scene({
    id: `phone-${screen}-reconnecting`,
    title: `Scheduled ${screen} reconnects to the host`,
    covers: [isList ? "phone.scheduled.reconnecting" : "phone.scheduled-item.offline"],
    setup: async (sim) => {
      await sim.offline(120_000);
    },
    rules: [...list([row]), detail()],
    open: {
      phone: isList
        ? "While already signed in with Chats open, open Scheduled after applying the scenario."
        : "Open Scheduled → Review the proof sheets while online. Apply this scenario with the item open.",
    },
    settle: text("Reconnecting"),
  });
}
