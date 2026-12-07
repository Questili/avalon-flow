import type { KinChatSummary } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./kinClient", () => ({ kinClient: {} }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));

import { kinChatStreamTask, kinChatTaskApart } from "./kinChatTaskApart";
import { kinSameFeedInput } from "./kinFeedRowsKept";
import { kinTaskChatsLive } from "./kinTaskChatLive";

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

describe("kinChatTaskApart", () => {
  it("keeps the chat it had when only the task changed, so the message list doesn't draw", () => {
    const before = chat({ task: task(1) });
    // Every event saves the chat again, so its saved time moves with the task.
    const after = chat({ task: task(2) }, 2);
    expect(kinChatTaskApart(before as never, after as never)).toBe(before);
    // The pin still reads the newest task from the stream itself.
    expect(kinChatStreamTask(after as never)?.steps).toEqual({ done: 2, total: 3 });
  });

  it("takes the new chat when anything else changed with it", () => {
    const before = chat({ task: task(1) });
    const after = AsyncResult.success({
      value: { messages: [...messages, { messageId: "m-2" }], presence, task: task(2) },
      live: true,
      savedAt: null,
    });
    expect(kinChatTaskApart(before as never, after as never)).toBe(after);
    const offline = AsyncResult.success({ ...before.value, live: false });
    expect(kinChatTaskApart(before as never, offline as never)).toBe(offline);
  });
});

const lastMessage = { messageId: "m-1" };
const summary = (over: Partial<KinChatSummary>) =>
  ({
    chatId: "task-chat-1",
    unread: 1,
    lastMessage,
    lastAuthorName: "Zoya Sheikh",
    task: task(1),
    ...over,
  }) as unknown as KinChatSummary;

describe("kinTaskChatsLive", () => {
  it("stays the same map while no task chat changed, so a task list keyed on it doesn't redraw", () => {
    const first = kinTaskChatsLive(new Map(), [
      summary({}),
      summary({ chatId: "direct", task: undefined } as never),
    ]);
    expect([...first.keys()]).toEqual(["task-chat-1"]);
    expect(first.get("task-chat-1")?.taskKey).toBe("W-1");
    const otherNews = [
      summary({}),
      summary({ chatId: "direct", task: undefined, unread: 5 } as never),
    ];
    expect(kinTaskChatsLive(first, otherNews)).toBe(first);
  });

  it("is a new map once a task chat's count or newest message moves", () => {
    const first = kinTaskChatsLive(new Map(), [summary({})]);
    const read = kinTaskChatsLive(first, [summary({ unread: 0 })]);
    expect(read).not.toBe(first);
    expect(read.get("task-chat-1")?.unread).toBe(0);
  });
});

describe("kinSameFeedInput", () => {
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
    expect(kinSameFeedInput(input(), input())).toBe(true);
  });

  it("draws again when the chat, the reader or the day moved", () => {
    expect(kinSameFeedInput(input(), input({ live: { messages, presence: [] } }))).toBe(false);
    const renamed = { personId: "p-1", agentNames: new Map([["a-1", "Finance"]]) };
    expect(kinSameFeedInput(input(), input({ viewer: renamed }))).toBe(false);
    expect(kinSameFeedInput(input(), input({ dayStart: new Date(2026, 11, 9) }))).toBe(false);
  });
});
