// oxlint-disable effecttsgo/global-date -- Fixtures read times against a fixed clock.
import { describe, expect, it } from "@effect/vitest";
import {
  KinAgentId,
  KinChatId,
  KinPersonId,
  type KinChatSummary,
  type KinChatTaskRef,
  type KinTaskDiscussion,
} from "@t3tools/contracts";

import {
  kinChatTaskView,
  kinTaskChatsMatching,
  kinTaskChatReadOnly,
  kinTaskDiscussCard,
  kinTaskDirectDraft,
  kinTaskPinView,
  kinTaskPinWords,
  kinTaskDiscussStartText,
  kinTaskDiscussMembersText,
  kinTaskChatAddsText,
  kinTaskRowDiscussion,
  type KinTaskChatLive,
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
const inboxRow = (row: { unread: number; body: string; at: string }): KinTaskChatLive => ({
  unread: row.unread,
  lastAuthorName: "Priya Nair",
  lastMessage: {
    body: row.body,
    author: { _tag: "human", personId: priya, memberId: "m-priya" },
    createdAt: row.at,
  } as unknown as KinChatSummary["lastMessage"],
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

it("names the task only in an empty direct composer, keeping every kind of unsent work separate", () => {
  const task = { key: "W-12", title: "Review wireframes" };
  const empty = { text: "", attachments: 0, hasReference: false };
  expect(kinTaskDirectDraft(task, empty)).toEqual({
    draft: "About W-12 (Review wireframes): ",
    notice: null,
  });
  for (const held of [
    { text: "  " },
    { text: "another message" },
    { attachments: 1 },
    { hasReference: true },
  ]) {
    const ready = kinTaskDirectDraft(task, { ...empty, ...held });
    expect(ready.draft).toBeNull();
    expect(ready.notice).toContain(task.key);
  }
});

describe("kinTaskDiscussCard", () => {
  it("a chat the reader is in opens straight away, with its newest message and unread count", () => {
    expect(card()).toEqual({
      kind: "chat",
      chatId,
      others: ["Priya", "Daniel"],
      last: {
        who: { _tag: "person", personId: priya },
        author: "Priya Nair",
        avatar: expect.objectContaining({ kind: "person" }),
        at: "2026-12-08T09:30:00.000Z",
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

  it("opens the agent holder directly, but never infers a holder from a stale member list", () => {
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
          members: [person(me, "Mira")],
        }),
        owner: milo.principal,
        nameOf: () => milo.name,
      }),
    ).toMatchObject({ kind: "start", others: ["Milo"] });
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

  it("follows the reader's inbox row: its count, and its message when newer", () => {
    const live = inboxRow({ unread: 5, body: "Moved to Friday", at: "2026-12-08T09:50:00.000Z" });
    expect(card({ live })).toMatchObject({
      unread: 5,
      last: { author: "Priya Nair", body: "Moved to Friday", at: "2026-12-08T09:50:00.000Z" },
    });
    // An older row (the task was read after it) keeps the task's own message.
    const older = inboxRow({ unread: 1, body: "Old", at: "2026-12-08T08:00:00.000Z" });
    expect(card({ live: older })?.last?.body).toBe("Could the summary move above the picker?");
    // The reader's own newest line, which the row leaves unnamed, is named by the client.
    const own = inboxRow({ unread: 0, body: "On it", at: "2026-12-08T09:55:00.000Z" });
    const ownMessage = {
      ...own.lastMessage,
      author: { _tag: "human", personId: me, memberId: "m-mira" },
    } as unknown as KinChatSummary["lastMessage"];
    expect(
      card({
        live: { ...own, lastMessage: ownMessage, lastAuthorName: undefined },
        nameOf: (who) => (who._tag === "person" && who.personId === me ? "You" : "?"),
      })?.last?.author,
    ).toBe("You");
  });

  it("a reader with an inbox row for the chat is in it, whatever an older read listed", () => {
    expect(
      card({
        discussion: discussion({ members: [person(priya, "Priya")] }),
        live: inboxRow({ unread: 1, body: "Hi", at: "2026-12-08T09:50:00.000Z" }),
      }),
    ).toMatchObject({ kind: "chat", unread: 1 });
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

  it("previews the inbox row's newer message, not the list's", () => {
    const live = inboxRow({ unread: 2, body: "Moved to\nFriday", at: "2026-12-08T09:50:00.000Z" });
    expect(kinTaskRowDiscussion(discussion(), undefined, live)).toEqual({
      chatId,
      unread: 2,
      preview: "Priya: Moved to Friday",
    });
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

  it("words who a chat holds and who it would hold the same on both clients", () => {
    expect(kinTaskDiscussStartText([])).toBe("Start a chat");
    expect(kinTaskDiscussStartText(["Priya", "Daniel"])).toBe("Start a chat with Priya and Daniel");
    expect(kinTaskDiscussStartText(["Priya", "Daniel", "Milo"])).toBe(
      "Start a chat with Priya and 2 others",
    );
    expect(kinTaskDiscussMembersText([], true)).toBe("Just you");
    expect(kinTaskDiscussMembersText([], false)).toBeNull();
    expect(kinTaskDiscussMembersText(["Priya"], true)).toBe("You and Priya");
    expect(kinTaskDiscussMembersText(["Priya", "Daniel", "Milo"], false)).toBe(
      "Priya and 2 others",
    );
    expect(kinTaskChatAddsText("Glaze test")).toBe("Anyone you add is put on Glaze test too.");
  });

  it("reads only a dropped task's chat", () => {
    expect(kinTaskChatReadOnly(ref({ state: "dropped" }))).toBe(true);
    expect(kinTaskChatReadOnly(ref({ state: "done" }))).toBe(false);
    expect(kinTaskChatReadOnly(undefined)).toBe(false);
  });
});
