import { AvalonChatId, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createAvalonAnswerDelivery,
  type AvalonAnswer,
  type AvalonAnswerOutcome,
} from "./avalonAnswerDelivery";

const host = EnvironmentId.make("env-1");
const other = EnvironmentId.make("env-2");
const answer = (environmentId = host): AvalonAnswer => ({
  environmentId,
  chatId: AvalonChatId.make("chat-1"),
  input: {
    widgetId: AvalonWidgetId.make("choice:1"),
    revision: 2,
    actionId: "choose",
    value: "yes",
    clientActionId: "push:note-1:answer_1",
  },
});

/** One phone: its file outlives each run of the app, and `launch` starts another run. */
function phone() {
  let file: string | null = null;
  const online = { host: host as EnvironmentId | null, ready: false };
  const posted: Array<string> = [];
  const told: Array<string | null> = [];
  const answers: Array<AvalonAnswerOutcome> = [];
  const launch = () => {
    const registry = AtomRegistry.make();
    const delivery = createAvalonAnswerDelivery({
      registry,
      storage: {
        load: async () => file,
        save: async (payload) => {
          file = payload;
        },
      },
      host: () => online.host,
      ready: (environmentId) => online.ready && environmentId === online.host,
      act: async ({ input }) => {
        posted.push(input.clientActionId);
        return answers.shift() ?? { _tag: "posted" };
      },
      tell: (_answer, failure) => told.push(failure?.message ?? null),
      isForeground: () => false,
    });
    return { delivery, waiting: () => registry.get(delivery.waitingAtom).length };
  };
  return { launch, online, posted, told, answers };
}

describe("an answer tapped on a notification", () => {
  it("survives the app closing offline and posts once, under the same id, on connect", async () => {
    const app = phone();
    const first = app.launch();
    await first.delivery.post(answer());
    expect(app.posted).toEqual([]);
    expect(first.waiting()).toBe(1);

    const second = app.launch();
    app.online.ready = true;
    await second.delivery.hostChanged();
    await second.delivery.hostChanged();
    expect(app.posted).toEqual(["push:note-1:answer_1"]);
    expect(second.waiting()).toBe(0);

    await app.launch().delivery.hostChanged();
    expect(app.posted).toHaveLength(1);
  });

  it("keeps an answer the host never replied to, and drops one it refused after saying so", async () => {
    const app = phone();
    app.online.ready = true;
    app.answers.push(
      { _tag: "offline" },
      { _tag: "refused", failure: { message: "The card changed." } },
    );
    const run = app.launch();
    await run.delivery.post(answer());
    expect(run.waiting()).toBe(1);
    expect(app.told).toEqual([]);
    await run.delivery.resume();
    expect(run.waiting()).toBe(0);
    expect(app.told).toEqual(["The card changed."]);
  });

  it("says so when it came from a computer this phone doesn't use", async () => {
    const app = phone();
    const run = app.launch();
    await run.delivery.post(answer(other));
    expect(app.told).toEqual([null]);
    expect(app.posted).toEqual([]);
    expect(run.waiting()).toBe(0);
  });

  it("never goes out once its session ended, even before the file was read", async () => {
    const app = phone();
    await app.launch().delivery.post(answer());
    const next = app.launch();
    await next.delivery.clearEnvironment(host);
    app.online.ready = true;
    await next.delivery.hostChanged();
    await app.launch().delivery.hostChanged();
    expect(app.posted).toEqual([]);
  });

  it("doesn't bring an answer back when its session ends while it is on its way", async () => {
    const app = phone();
    app.online.ready = true;
    const registry = AtomRegistry.make();
    const reply = Promise.withResolvers<AvalonAnswerOutcome>();
    const tell = vi.fn();
    const saved: Array<string> = [];
    const delivery = createAvalonAnswerDelivery({
      registry,
      storage: { load: async () => null, save: async (payload) => void saved.push(payload) },
      host: () => host,
      ready: () => true,
      act: () => reply.promise,
      tell,
      isForeground: () => false,
    });
    const posting = delivery.post(answer());
    await delivery.clearEnvironment(host);
    reply.resolve({ _tag: "refused", failure: { message: "No." } });
    await posting;
    expect(tell).not.toHaveBeenCalled();
    expect(JSON.parse(saved.at(-1) ?? "").answers).toEqual([]);
  });
});
