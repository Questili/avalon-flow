// oxlint-disable effecttsgo/global-date -- Fixtures read times against a fixed clock.
import { describe, expect, it } from "@effect/vitest";
import { type KinChatTaskRef } from "@t3tools/contracts";

import {
  kinTaskChatsMatching,
  kinTaskChatReadOnly,
  kinTaskPinView,
  kinTaskPinWords,
} from "./kinTaskDiscuss.ts";

const now = new Date("2026-12-08T10:00:00.000Z");

const ref = (over: Partial<KinChatTaskRef> = {}): KinChatTaskRef => ({
  key: "tasks:12",
  space: "tasks",
  title: "Finalize the picker screens",
  state: "doing",
  dueAt: null,
  dueAllDay: true,
  late: false,
  closedAt: null,
  ...over,
});

describe("kinTaskChatsMatching", () => {
  const chats = [
    { chatId: "a", task: ref({ title: "Finalize the picker screens" }) },
    { chatId: "b" },
    { chatId: "c", task: ref({ title: "Renew the domain" }) },
  ];
  it("finds task chats by their task's title, in any case", () => {
    expect(kinTaskChatsMatching(chats, " PICKER ").map((chat) => chat.chatId)).toEqual(["a"]);
    expect(kinTaskChatsMatching(chats, "")).toEqual([]);
  });
});

describe("kinTaskPinView and kinTaskChatReadOnly", () => {
  const zones = { zone: "UTC", readerZone: null };
  it("says where the task stands, late past its day, and drops date and steps once closed", () => {
    expect(
      kinTaskPinView(
        ref({ dueAt: "2026-12-07T00:00:00.000Z", steps: { done: 1, total: 2 } }),
        zones,
        now,
      ),
    ).toMatchObject({ state: "doing", late: true, closed: false, steps: { done: 1, total: 2 } });
    expect(
      kinTaskPinView(ref({ state: "done", steps: { done: 2, total: 2 } }), zones, now),
    ).toMatchObject({ due: null, late: false, steps: null, closed: true });
  });

  it("says who holds it and the next step, and reads an older host's task without them", () => {
    const words = (task: KinChatTaskRef) => kinTaskPinWords(kinTaskPinView(task, zones, now));
    expect(
      words(ref({ steps: { done: 1, total: 3 }, holderName: "Priya", nextStep: "Fire a tile" })),
    ).toMatchObject({
      state: "In progress",
      holder: "Priya",
      steps: "1 of 3 steps",
      next: "Next: Fire a tile",
    });
    expect(words(ref())).toMatchObject({ holder: null, steps: null, next: null, due: null });
    expect(
      words(ref({ state: "done", holderName: "Priya", nextStep: "Fire a tile" })),
    ).toMatchObject({ state: "Done", holder: "Priya", next: null });
  });

  it("says the step in its Space's words, and nothing for a record that has no steps", () => {
    const step = (over: Partial<KinChatTaskRef>) =>
      kinTaskPinWords(kinTaskPinView(ref(over), zones, now)).state;
    expect(step({ state: "open", stage: "Part paid" })).toBe("Part paid");
    expect(step({ state: "open", stage: null })).toBeNull();
    expect(step({ state: "done", stage: null })).toBe("Done");
  });

  it("reads only a dropped task's chat", () => {
    expect(kinTaskChatReadOnly(ref({ state: "dropped" }))).toBe(true);
    expect(kinTaskChatReadOnly(ref({ state: "done" }))).toBe(false);
    expect(kinTaskChatReadOnly(undefined)).toBe(false);
  });
});
