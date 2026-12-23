import type { AvalonChatSummary } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./avalonClient", () => ({ avalonClient: {} }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));

import { avalonChatStreamTask, avalonChatTaskApart } from "./avalonChatTaskApart";
import { avalonSameFeedInput } from "./avalonFeedRowsKept";
import { avalonTaskChatsLive } from "./avalonTaskChatLive";

const task = (done: number) => ({
  key: "W-1",
  title: "Design the booking flow screens",
  state: "doing",
  dueAt: null,
  dueAllDay: true,
  late: false,
  closedAt: null,
  steps: { done, total: 3 },
});
const messages = [{ messageId: "m-1" }];
const presence: Array<unknown> = [];
// A task event spreads the chat it had, so every other field keeps its object.
const chat = (value: Record<string, unknown>, savedAt: number | null = null) =>
  AsyncResult.success({ value: { messages, presence, ...value }, live: true, savedAt });

describe("avalonChatTaskApart", () => {
  it("keeps the chat it had when only the task changed, so the message list doesn't draw", () => {
    const before = chat({ task: task(1) });
    // Every event saves the chat again, so its saved time moves with the task.
    const after = chat({ task: task(2) }, 2);
    expect(avalonChatTaskApart(before as never, after as never)).toBe(before);
    // The pin still reads the newest task from the stream itself.
    expect(avalonChatStreamTask(after as never)?.steps).toEqual({ done: 2, total: 3 });
  });

  it("takes the new chat when anything else changed with it", () => {
    const before = chat({ task: task(1) });
    const after = AsyncResult.success({
      value: { messages: [...messages, { messageId: "m-2" }], presence, task: task(2) },
      live: true,
      savedAt: null,
    });
    expect(avalonChatTaskApart(before as never, after as never)).toBe(after);
    const offline = AsyncResult.success({ ...before.value, live: false });
    expect(avalonChatTaskApart(before as never, offline as never)).toBe(offline);
  });
});

const lastMessage = { messageId: "m-1" };
const summary = (over: Partial<AvalonChatSummary>) =>
  ({
    chatId: "task-chat-1",
    unread: 1,
    lastMessage,
    lastAuthorName: "Zoya Sheikh",
    task: task(1),
    ...over,
  }) as unknown as AvalonChatSummary;

describe("avalonTaskChatsLive", () => {
  it("stays the same map while no task chat changed, so a task list keyed on it doesn't redraw", () => {
    const first = avalonTaskChatsLive(new Map(), [
      summary({}),
      summary({ chatId: "direct", task: undefined } as never),
    ]);
    expect([...first.keys()]).toEqual(["task-chat-1"]);
    expect(first.get("task-chat-1")?.taskKey).toBe("W-1");
    const otherNews = [
      summary({}),
      summary({ chatId: "direct", task: undefined, unread: 5 } as never),
    ];
    expect(avalonTaskChatsLive(first, otherNews)).toBe(first);
  });

  it("is a new map once a task chat's count or newest message moves", () => {
    const first = avalonTaskChatsLive(new Map(), [summary({})]);
    const read = avalonTaskChatsLive(first, [summary({ unread: 0 })]);
    expect(read).not.toBe(first);
    expect(read.get("task-chat-1")?.unread).toBe(0);
  });
});

describe("avalonSameFeedInput", () => {
  const live = { messages, presence };
  const input = (over: Record<string, unknown> = {}) =>
    ({
      chatId: "task-chat-1",
      live,
      viewer: { personId: "p-1", agentNames: new Map([["a-1", "Chief of staff"]]) },
      dayStart: new Date(2026, 11, 8),
      newLine: null,
      ...over,
    }) as never;

  it("keeps the rows when the parent only rebuilt the viewer and the day", () => {
    expect(avalonSameFeedInput(input(), input())).toBe(true);
  });

  it("draws again when the chat, the reader or the day moved", () => {
    expect(avalonSameFeedInput(input(), input({ live: { messages, presence: [] } }))).toBe(false);
    const renamed = { personId: "p-1", agentNames: new Map([["a-1", "Finance"]]) };
    expect(avalonSameFeedInput(input(), input({ viewer: renamed }))).toBe(false);
    expect(avalonSameFeedInput(input(), input({ dayStart: new Date(2026, 11, 9) }))).toBe(false);
  });
});
