// @effect-diagnostics globalDate:off - Fixtures read times against a fixed clock.
import { describe, expect, it } from "@effect/vitest";
import {
  KinAgentId,
  KinChatId,
  KinPersonId,
  type KinChatTaskRef,
  type KinTaskDiscussion,
} from "@t3tools/contracts";

import {
  kinChatTaskView,
  kinTaskChatsMatching,
  kinTaskDiscussCard,
  kinTaskRowDiscussion,
} from "./kinTaskDiscuss.ts";

const me = KinPersonId.make("person-mira");
const priya = KinPersonId.make("person-priya");
const daniel = KinPersonId.make("person-daniel");
const chatId = KinChatId.make("chat-task-1");
const now = new Date("2026-12-08T10:00:00.000Z");
const person = (personId: KinPersonId, name: string) => ({
  principal: { _tag: "person" as const, personId },
  name,
});
const message = {
  body: "Could the summary\nmove above the picker?",
  author: { _tag: "person" as const, personId: priya },
  authorName: "Priya Nair",
  at: "2026-12-08T09:30:00.000Z",
  attachmentCount: 1,
  attachmentName: "confirm-step.png",
};
const discussion = (over: Partial<KinTaskDiscussion> = {}): KinTaskDiscussion => ({
  chatId,
  unread: 2,
  lastMessage: message,
  members: [person(me, "Mira"), person(priya, "Priya"), person(daniel, "Daniel")],
  ...over,
});
const card = (over: Partial<Parameters<typeof kinTaskDiscussCard>[0]> = {}) =>
  kinTaskDiscussCard({
    discussion: discussion(),
    state: "doing",
    me,
    canDiscuss: true,
    now,
    ...over,
  });

describe("kinTaskDiscussCard", () => {
  it("a chat the reader is in opens straight away, with its newest message and unread count", () => {
    expect(card()).toEqual({
      kind: "chat",
      chatId,
      others: ["Priya", "Daniel"],
      last: {
        author: "Priya Nair",
        avatar: expect.objectContaining({ kind: "person" }),
        when: expect.any(String),
        body: "Could the summary move above the picker?",
        attachment: "confirm-step.png",
      },
      unread: 2,
      note: null,
    });
  });

  it("before anyone discussed it, names who the chat would be with", () => {
    const start = card({
      discussion: discussion({ chatId: null, unread: 0, lastMessage: null }),
    });
    expect(start).toMatchObject({ kind: "start", chatId: null, others: ["Priya", "Daniel"] });
    expect(start?.last).toBeNull();
  });

  it("a task with only the reader on it asks who to talk with, never a one-person chat", () => {
    expect(
      card({
        discussion: discussion({
          chatId: null,
          unread: 0,
          lastMessage: null,
          members: [person(me, "Mira")],
        }),
      }),
    ).toMatchObject({ kind: "solo", others: [], note: "solo" });
  });

  it("an agent holding the task is never offered as who the chat is with: it joins only when named", () => {
    const milo = {
      principal: { _tag: "agent" as const, agentId: KinAgentId.make("agent-milo") },
      name: "Milo",
    };
    expect(
      card({
        discussion: discussion({
          chatId: null,
          unread: 0,
          lastMessage: null,
          members: [person(me, "Mira"), milo],
        }),
      }),
    ).toMatchObject({ kind: "solo", others: [] });
  });

  it("a chat the reader may see and is not in says opening adds them, and shows no unread", () => {
    expect(
      card({
        discussion: discussion({ members: [person(priya, "Priya"), person(daniel, "Daniel")] }),
      }),
    ).toMatchObject({ kind: "join", unread: 0, note: "join" });
  });

  it("a dropped task's chat stays to read and says why it can't be written to", () => {
    expect(card({ state: "dropped" })).toMatchObject({ kind: "chat", note: "dropped" });
  });

  it("without the people a task read sends, never claims the reader is alone or outside", () => {
    expect(card({ discussion: discussion({ members: undefined }) })).toMatchObject({
      kind: "chat",
      others: [],
      note: null,
    });
    expect(
      card({ discussion: discussion({ chatId: null, lastMessage: null, members: undefined }) }),
    ).toMatchObject({ kind: "start", note: null });
  });

  it("offers nothing where there is nothing to open", () => {
    // An older host, with no discussion on the task.
    expect(card({ discussion: undefined })).toBeNull();
    // A dropped task nobody discussed.
    expect(card({ state: "dropped", discussion: discussion({ chatId: null }) })).toBeNull();
    // The host refuses Discuss to this reader, and they are in no chat: no invented access.
    expect(card({ canDiscuss: false, discussion: discussion({ chatId: null }) })).toBeNull();
    expect(
      card({
        canDiscuss: false,
        discussion: discussion({ members: [person(priya, "Priya")] }),
      }),
    ).toBeNull();
    // Already in the chat, they still read it.
    expect(card({ canDiscuss: false })).toMatchObject({ kind: "chat" });
  });

  it("an agent's message shows its avatar; the host's own lines show none", () => {
    const agent = card({
      discussion: discussion({
        lastMessage: {
          ...message,
          author: { _tag: "agent", agentId: KinAgentId.make("agent-milo") },
          authorName: "Milo",
        },
      }),
    });
    expect(agent?.last?.avatar).toMatchObject({ kind: "agent" });
    const system = card({
      discussion: discussion({ lastMessage: { ...message, author: { _tag: "system" } } }),
    });
    expect(system?.last?.avatar).toBeNull();
  });
});

describe("kinTaskRowDiscussion", () => {
  it("shows the newest message under the row and the live count on its pill", () => {
    expect(kinTaskRowDiscussion(discussion(), 3)).toEqual({
      chatId,
      unread: 3,
      preview: "Priya: Could the summary move above the picker?",
    });
  });

  it("goes quiet once read, whatever the list last said", () => {
    expect(kinTaskRowDiscussion(discussion({ unread: 4 }), 0)).toBeNull();
    expect(kinTaskRowDiscussion(discussion({ unread: 0 }), undefined)).toBeNull();
    expect(kinTaskRowDiscussion(discussion({ chatId: null }), undefined)).toBeNull();
    expect(kinTaskRowDiscussion(undefined, 2)).toBeNull();
  });

  it("names a file when the newest message is only a file", () => {
    expect(
      kinTaskRowDiscussion(discussion({ lastMessage: { ...message, body: "  " } }), undefined)
        ?.preview,
    ).toBe("Priya: confirm-step.png");
  });
});

const ref = (over: Partial<KinChatTaskRef> = {}): KinChatTaskRef => ({
  key: "W-12" as KinChatTaskRef["key"],
  title: "Finalize the picker screens",
  state: "doing",
  dueAt: null,
  dueAllDay: true,
  late: false,
  closedAt: null,
  ...over,
});

describe("kinChatTaskView", () => {
  const zones = { zone: "UTC", readerZone: null };
  it("reads as a pinned task: its steps and due day, live", () => {
    expect(
      kinChatTaskView(
        ref({ steps: { done: 1, total: 2 }, dueAt: "2026-12-09T00:00:00.000Z" }),
        now,
        zones,
      ),
    ).toMatchObject({
      title: "Finalize the picker screens",
      line: "1 of 2 steps · due tomorrow",
      tone: "normal",
    });
  });

  it("turns red once late and quiet once done", () => {
    expect(
      kinChatTaskView(ref({ dueAt: "2026-12-05T00:00:00.000Z", late: true }), now, zones).tone,
    ).toBe("late");
    expect(kinChatTaskView(ref({ state: "done" }), now, zones)).toMatchObject({
      tone: "muted",
      line: "Done",
    });
  });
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
