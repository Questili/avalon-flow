import {
  EnvironmentId,
  AvalonChatId,
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  type AvalonChatOpensIn,
  type AvalonChatTaskRef,
  type AvalonRecordDetail,
  type AvalonTaskDiscussion,
  type AvalonWorkUpdateInput,
} from "@t3tools/contracts";
import { avalonAskRecordRef } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  avalonPendingRefAtom,
  avalonPendingRefKey,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import { avalonWorkRow } from "@t3tools/client-runtime/avalon/avalonWork";
import { Atom } from "effect/reactivity";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  opensIn: "side" as AvalonChatOpensIn,
  calls: [] as Array<Record<string, unknown>>,
  answer: null as unknown,
  pin: null as Pick<AvalonRecordDetail, "state" | "waitingOn" | "rev"> | null,
  inbox: [] as Array<Record<string, unknown>>,
  allowed: true,
  refuse: null as string | null,
  /** Puts these rows in the inbox, as its stream does. */
  setInbox: null as ((registry: { readonly refresh: (atom: never) => void }) => void) | null,
}));

vi.mock(import("./useAvalonChatOpensIn"), () => ({ useAvalonChatOpensIn: () => host.opensIn }));
vi.mock(import("./AvalonWorkItemSheet"), () => ({
  AvalonWorkItemSheet: ((props: { readonly itemKey: string }) => (
    <p>Task {props.itemKey}</p>
  )) as never,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts");
  const allowed = Atom.make(() => host.allowed);
  const live = Atom.make(AsyncResult.initial());
  const item = Atom.make(() =>
    host.pin === null
      ? AsyncResult.initial()
      : AsyncResult.success({ ...host.pin, can: { states: ["done", "open"] } }),
  );
  const inboxOf = () =>
    AsyncResult.success({
      value: {
        chats: host.inbox.map((one) => ({ lastMessage: null, task: { key: "W" }, ...one })),
      },
      live: true,
      savedAt: null,
    });
  // Read from the test's rows whenever it is read again, mounted or not.
  const inbox = Atom.make(inboxOf);
  host.setInbox = (registry) => registry.refresh(inbox as never);
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      inbox: () => inbox,
      workLive: () => live,
      workItem: () => item,
      workUpdate: {
        label: "test:workUpdate",
        permissionAtom: () => allowed,
        run: commandRun(async (_registry: unknown, { input }: { input: AvalonWorkUpdateInput }) => {
          host.pin = {
            rev: input.rev + 1,
            state: input.state!,
            waitingOn: input.waitingOn ?? null,
          };
          return AsyncResult.success(host.pin);
        }),
      },
      workDiscuss: {
        label: "test:workDiscuss",
        permissionAtom: () => allowed,
        run: commandRun(async (_registry: unknown, value: { readonly input: unknown }) => {
          host.calls.push(value.input as Record<string, unknown>);
          return host.refuse === null
            ? AsyncResult.success(host.answer)
            : AsyncResult.failure(
                Cause.fail(new Refused({ reason: "not_allowed", message: host.refuse })),
              );
        }),
      },
    } as never,
  };
});

import "~/index.css";
import type { AnyRouter } from "@tanstack/react-router";
import { act, render } from "../../test/render";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  clearAvalonDraft,
  avalonAttachmentTarget,
  avalonDraftKey,
  avalonDraftAtom,
} from "./avalonDraft";
import { AvalonChatWithPanel } from "./AvalonSidePanel";
import { AvalonChatTaskPin } from "./AvalonChatTaskPin";
import { AvalonTaskDiscussCard, AvalonTaskRowChat } from "./AvalonTaskDiscuss";
import { AvalonWorkRow } from "./AvalonWorkTasks";

// Northwind Bakery, invented: Rhea reads, Priya and Daniel are on the task.
const env = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");
const rhea = AvalonPersonId.make("rhea");
const priya = AvalonPersonId.make("priya");
const daniel = AvalonPersonId.make("daniel");
const names = {
  people: new Map<string, string>([
    ["rhea", "Rhea"],
    ["priya", "Priya"],
    ["daniel", "Daniel"],
  ]),
  agents: new Map<string, string>([["milo", "Milo"]]),
  me: rhea,
  zone: "UTC",
};
const now = new Date("2026-12-08T12:00:00.000Z");
const key = AvalonRecordKey.make("W-12");
const title = "Invented: finalise the cake order form";
const member = (personId: AvalonPersonId, name: string) => ({
  principal: { _tag: "person" as const, personId },
  name,
});
const people = [member(rhea, "Rhea"), member(priya, "Priya"), member(daniel, "Daniel")];
const taskChat = AvalonChatId.make("chat-task-w12");
const discussed = (over: Partial<AvalonTaskDiscussion> = {}): AvalonTaskDiscussion =>
  ({
    chatId: taskChat,
    unread: 0,
    lastMessage: {
      body: "Invented: could the summary move above the time picker?",
      author: { _tag: "person", personId: priya },
      authorName: "Priya",
      at: "2026-12-08T10:02:00.000Z",
      attachmentCount: 1,
      attachmentName: "confirm-step.png",
    },
    members: people,
    ...over,
  }) as AvalonTaskDiscussion;
const teammates = {
  leads: [],
  people: [
    {
      key: `person:${priya}`,
      principal: { _tag: "person" as const, personId: priya },
      name: "Priya",
      avatar: { kind: "person" as const, seed: "person:priya" },
      line: null,
      current: false,
    },
  ],
} as never;

async function setup(answer: unknown = null, opensIn: AvalonChatOpensIn = "side") {
  host.calls = [];
  host.answer = answer;
  host.pin = null;
  host.opensIn = opensIn;
  host.allowed = true;
  host.refuse = null;
  await inbox([]);
}
const inbox = async (rows: Array<Record<string, unknown>>) => {
  host.inbox = rows;
  await act(() => host.setInbox!(appAtomRegistry));
};
const said = (body: string, createdAt: string) => ({
  messageId: `m-${createdAt}`,
  body,
  author: { _tag: "human", personId: priya, memberId: "m-priya" },
  createdAt,
});

const card = (item: Partial<Parameters<typeof AvalonTaskDiscussCard>[0]["item"]>) => (
  <AppAtomRegistryProvider>
    <AvalonTaskDiscussCard
      environmentId={env}
      orgId={orgId}
      item={{
        key,
        title,
        owner: { _tag: "person", personId: rhea },
        state: "doing",
        discussion: discussed(),
        ...item,
      }}
      names={names}
      now={now}
      teammates={teammates}
    />
  </AppAtomRegistryProvider>
);
const at = (screen: { readonly router: AnyRouter | undefined }) =>
  screen.router!.state.location.pathname;

describe("a task's Discuss card", () => {
  it("before anyone discussed it: names who it opens with and makes the chat on first use", async () => {
    await setup({ _tag: "chat", chat: { chatId: taskChat }, created: true });
    await page.viewport(1440, 900);
    await using screen = await render(
      card({ discussion: { chatId: null, unread: 0, lastMessage: null, members: people } }),
      { router: "/avalon/env-1/org-1/tasks" },
    );
    const open = page.getByRole("button", { name: "Start a chat with Priya and Daniel" });
    await expect.element(open.getByText("Start a chat with Priya and Daniel")).toBeVisible();
    await userEvent.click(open);
    await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-task-w12"));
    expect(host.calls).toEqual([{ orgId, key, direct: {} }]);
  });

  it("with a chat: the newest line, its file and how many are new, opening the chat itself", async () => {
    await setup();
    await inbox([{ chatId: taskChat, unread: 2 }]);
    await using screen = await render(card({}), { router: "/avalon/env-1/org-1/tasks" });
    await expect.element(page.getByText("2 new")).toBeVisible();
    await expect.element(page.getByText("Priya", { exact: true })).toBeVisible();
    await expect
      .element(page.getByText("Invented: could the summary move above the time picker?"))
      .toBeVisible();
    await expect.element(page.getByText("confirm-step.png")).toBeVisible();
    await expect.element(page.getByText("You, Priya and Daniel")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Discuss: 2 new. Open the chat" }));
    await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-task-w12"));
    // Already in it: no call to the host, the chat just opens.
    expect(host.calls).toEqual([]);
  });

  it("follows the chat live: a new message and its count, without reading the task again", async () => {
    await setup();
    await inbox([{ chatId: taskChat, unread: 0 }]);
    await using _screen = await render(
      card({ discussion: discussed({ members: [member(rhea, "Rhea"), member(priya, "Priya")] }) }),
    );
    await expect.element(page.getByText("You and Priya")).toBeVisible();
    await inbox([
      {
        chatId: taskChat,
        unread: 1,
        lastAuthorName: "Priya",
        lastMessage: said("Invented: moved to Friday", "2026-12-08T11:30:00.000Z"),
      },
    ]);
    await expect.element(page.getByText("Invented: moved to Friday")).toBeVisible();
    await expect.element(page.getByText("1 new")).toBeVisible();
  });

  it("keeps the direct chat's draft and attachments separate even if there is no text yet", async () => {
    const chatId = AvalonChatId.make("chat-pair");
    const draftKey = avalonDraftKey(env, orgId, chatId);
    const target = avalonAttachmentTarget(draftKey);
    const file = {
      type: "file" as const,
      id: "only-file",
      name: "private.pdf",
      mimeType: "application/pdf",
      sizeBytes: 4,
      file: null,
    };
    const store = useComposerDraftStore.getState();
    for (const text of ["Unrelated draft", ""]) {
      await setup({ _tag: "direct", chatId, task: { key, title } });
      clearAvalonDraft(draftKey);
      store.setPrompt(target, text);
      store.addFiles(target, [file], { appendReference: false });
      await using screen = await render(
        card({
          discussion: { chatId: null, unread: 0, lastMessage: null, members: people.slice(0, 2) },
        }),
        { router: "/avalon/env-1/org-1/tasks" },
      );
      await userEvent.click(page.getByRole("button", { name: "Open a direct chat with Priya" }));
      await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-pair"));
      expect(store.getComposerDraft(target)?.prompt).toBe(text);
      expect(store.getComposerDraft(target)?.files).toEqual([file]);
    }
    clearAvalonDraft(draftKey);
  });

  it("only the reader on it: opens their agent's chat, or a two-person chat with a teammate", async () => {
    await setup({
      _tag: "solo",
      agentChatId: AvalonChatId.make("chat-rhea-milo"),
      agentId: "milo",
      task: {},
    });
    const solo = { chatId: null, unread: 0, lastMessage: null, members: [member(rhea, "Rhea")] };
    {
      await using screen = await render(card({ discussion: solo }), {
        router: "/avalon/env-1/org-1/tasks",
      });
      await expect
        .element(page.getByText("Only you are on this task. Pick who to talk it over with."))
        .toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Your agent" }));
      await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-rhea-milo"));
    }
    const direct = AvalonChatId.make("chat-priya");
    const draftKey = avalonDraftKey(env, orgId, direct);
    clearAvalonDraft(draftKey);
    await setup({ _tag: "direct", chatId: direct, task: { key, title } });
    await using screen = await render(card({ discussion: solo }), {
      router: "/avalon/env-1/org-1/tasks",
    });
    await userEvent.click(page.getByRole("combobox", { name: "Teammate" }));
    await expect.element(page.getByPlaceholder("Search people", { exact: true })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: /Priya/ }));
    await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-priya"));
    expect(host.calls).toEqual([{ orgId, key, direct: { personId: priya } }]);
    expect(appAtomRegistry.get(avalonDraftAtom(draftKey))).toBe("");
    expect(
      appAtomRegistry.get(avalonPendingRefAtom(avalonPendingRefKey(env, direct)))?.ref,
    ).toEqual(avalonAskRecordRef({ key, title, kind: "task" }));
    appAtomRegistry.set(avalonPendingRefAtom(avalonPendingRefKey(env, direct)), null);
    clearAvalonDraft(draftKey);
  });

  it("a host that ignores a direct pick never gets a retry that would invite the teammate", async () => {
    await setup({ _tag: "solo", agentChatId: null, agentId: null, task: {} });
    const solo = { chatId: null, unread: 0, lastMessage: null, members: [member(rhea, "Rhea")] };
    await using screen = await render(card({ discussion: solo }), {
      router: "/avalon/env-1/org-1/tasks",
    });
    await userEvent.click(page.getByRole("combobox", { name: "Teammate" }));
    await userEvent.click(page.getByRole("option", { name: /Priya/ }));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(
        "This company's Avalon Flow is older than this app. Ask its owner to update its computer.",
      );
    expect(at(screen)).toBe("/avalon/env-1/org-1/tasks");
    expect(host.calls).toEqual([{ orgId, key, direct: { personId: priya } }]);
  });

  it("an agent holding the reader's task is the direct chat, not a task group", async () => {
    await setup({ _tag: "solo", agentChatId: "chat-agent", agentId: "milo", task: { key, title } });
    const milo = { principal: { _tag: "agent" as const, agentId: "milo" }, name: "Milo" };
    await using screen = await render(
      card({
        owner: { _tag: "agent", agentId: AvalonAgentId.make("milo") },
        discussion: {
          chatId: null,
          unread: 0,
          lastMessage: null,
          members: [member(rhea, "Rhea"), milo],
        } as AvalonTaskDiscussion,
      }),
    );
    await userEvent.click(page.getByRole("button", { name: "Open a direct chat with Milo" }));
    await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-agent"));
    const draftKey = avalonDraftKey(env, orgId, "chat-agent");
    expect(appAtomRegistry.get(avalonDraftAtom(draftKey))).toBe("");
    expect(
      appAtomRegistry.get(
        avalonPendingRefAtom(avalonPendingRefKey(env, AvalonChatId.make("chat-agent"))),
      )?.ref,
    ).toEqual(avalonAskRecordRef({ key, title, kind: "task" }));
    appAtomRegistry.set(
      avalonPendingRefAtom(avalonPendingRefKey(env, AvalonChatId.make("chat-agent"))),
      null,
    );
    clearAvalonDraft(draftKey);
  });

  it("says what the host refused, under the card", async () => {
    await setup();
    host.refuse = "Invented: this task is private.";
    await using _screen = await render(
      card({ discussion: { chatId: null, unread: 0, lastMessage: null, members: people } }),
    );
    await userEvent.click(page.getByRole("button", { name: "Start a chat with Priya and Daniel" }));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Invented: this task is private.");
  });

  it("a dropped task: its chat stays to read, and none is started for one without", async () => {
    await setup();
    {
      await using _screen = await render(card({ state: "dropped" }));
      await expect
        .element(page.getByText("This task was dropped, so its chat is read only."))
        .toBeVisible();
    }
    await using _screen = await render(
      card({
        state: "dropped",
        discussion: { chatId: null, unread: 0, lastMessage: null, members: people },
      }),
    );
    await expect.element(page.getByText("Discuss", { exact: true })).not.toBeInTheDocument();
  });

  it("a reader who sees the task but isn't in its chat joins it by opening it, and sees no count", async () => {
    await setup({ _tag: "chat", chat: { chatId: taskChat }, created: false });
    await using screen = await render(
      card({
        discussion: discussed({
          unread: 4,
          members: [member(priya, "Priya"), member(daniel, "Daniel")],
        }),
      }),
      { router: "/avalon/env-1/org-1/tasks" },
    );
    await expect
      .element(page.getByText("You're not in this chat yet. Opening it adds you."))
      .toBeVisible();
    await expect.element(page.getByText("4 new")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Discuss: open the chat" }));
    await vi.waitFor(() => expect(at(screen)).toBe("/avalon/env-1/org-1/chat-task-w12"));
    expect(host.calls).toEqual([{ orgId, key, direct: {} }]);
  });

  it("offers nothing the host wouldn't take: an older host, or a reader who may not discuss", async () => {
    await setup();
    {
      await using _old = await render(card({ discussion: undefined }));
      await expect.element(page.getByText("Discuss", { exact: true })).not.toBeInTheDocument();
    }
    host.allowed = false;
    await using _outside = await render(
      card({ discussion: discussed({ members: [member(priya, "Priya")] }) }),
    );
    await expect.element(page.getByText("Discuss", { exact: true })).not.toBeInTheDocument();
  });

  it("with no people sent, claims neither that the reader is alone nor that they are outside", async () => {
    await setup();
    await using _screen = await render(card({ discussion: discussed({ members: undefined }) }));
    await expect.element(page.getByText("Discuss", { exact: true })).toBeVisible();
    await expect.element(page.getByText(/not in this chat yet/)).not.toBeInTheDocument();
    await expect.element(page.getByText(/Only you are on this task/)).not.toBeInTheDocument();
  });
});

describe("a task row's chat line", () => {
  const row = (
    discussion: AvalonTaskDiscussion,
    onOpen: (chatId: AvalonChatId) => void = () => {},
  ) => (
    <AvalonTaskRowChat
      environmentId={env}
      task={{ key, title }}
      discussion={discussion}
      onOpen={onOpen}
    />
  );

  it("shows what is new with its newest line, and jumps to the chat; nothing new shows nothing", async () => {
    await setup();
    const opened: Array<string> = [];
    {
      await using _quiet = await render(
        <AppAtomRegistryProvider>{row(discussed())}</AppAtomRegistryProvider>,
      );
      await expect.element(page.getByRole("button")).not.toBeInTheDocument();
    }
    await inbox([{ chatId: taskChat, unread: 3 }]);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        {row(discussed(), (chatId) => void opened.push(chatId))}
      </AppAtomRegistryProvider>,
    );
    const line = page.getByRole("button", { name: `3 new in the chat about ${title}` });
    await expect
      .element(line)
      .toHaveTextContent("3Priya: Invented: could the summary move above the time picker?");
    await userEvent.click(line);
    expect(opened).toEqual([taskChat]);
  });

  it("rides on a task row in any list (a project's, a client's, a deal's), under its title", async () => {
    await setup();
    await inbox([{ chatId: taskChat, unread: 2 }]);
    const opened: Array<string> = [];
    const view = avalonWorkRow(
      {
        recordId: "r-w12",
        orgId,
        key,
        title,
        state: "doing",
        waitingOn: null,
        owner: { _tag: "person", personId: rhea },
        category: null,
        side: "ours",
        dueAt: null,
        dueAllDay: false,
        late: false,
        confirmed: true,
        sensitive: false,
        working: false,
        pullRequest: null,
        rev: 1,
        createdAt: "2026-12-01T08:00:00.000Z",
        updatedAt: "2026-12-01T08:00:00.000Z",
        closedAt: null,
        discussion: discussed(),
      } as never,
      names,
      now,
    );
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkRow
          row={view}
          saving={false}
          onOpen={() => {}}
          onAct={null}
          chat={{ environmentId: env, onOpen: (chatId) => void opened.push(chatId) }}
        />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: `2 new in the chat about ${title}` }));
    expect(opened).toEqual([taskChat]);
  });

  it("on a list that doesn't carry the chat (a client's, a deal's, sub-tasks), finds it by the task's key", async () => {
    await setup();
    await inbox([{ chatId: taskChat, unread: 0, task: { key } }]);
    const opened: Array<string> = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTaskRowChat
          environmentId={env}
          task={{ key, title }}
          onOpen={(chatId) => void opened.push(chatId)}
        />
        <AvalonTaskRowChat
          environmentId={env}
          task={{ key: "W-99", title: "Other" }}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("button")).not.toBeInTheDocument();
    await inbox([{ chatId: taskChat, unread: 2, task: { key } }]);
    const line = page.getByRole("button", { name: `2 new in the chat about ${title}` });
    await expect.element(line).toBeVisible();
    expect(page.getByRole("button").elements()).toHaveLength(1);
    await userEvent.click(line);
    expect(opened).toEqual([taskChat]);
  });

  it("on a 200-task list, a new message redraws only its own row and asks the window nothing", async () => {
    await setup();
    const chats = Array.from({ length: 200 }, (_, at) => AvalonChatId.make(`chat-${at}`));
    await inbox(chats.map((chatId) => ({ chatId, unread: 1 })));
    const draws = new Map<string, number>();
    const matchMedia = vi.spyOn(window, "matchMedia");
    await using _screen = await render(
      <AppAtomRegistryProvider>
        {chats.map((chatId) => (
          <Profiler
            key={chatId}
            id={chatId}
            onRender={(id) => draws.set(id, (draws.get(id) ?? 0) + 1)}
          >
            {row(discussed({ chatId, unread: 1 }))}
          </Profiler>
        ))}
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("button").nth(199)).toBeVisible();
    expect(matchMedia).not.toHaveBeenCalled();
    draws.clear();
    await inbox(chats.map((chatId, at) => ({ chatId, unread: at === 7 ? 2 : 1 })));
    await expect
      .element(page.getByRole("button", { name: `2 new in the chat about ${title}` }))
      .toBeVisible();
    expect([...draws.keys()]).toEqual(["chat-7"]);
    matchMedia.mockRestore();
  });
});

describe("the task pinned on top of its chat", () => {
  const ref = (over: Partial<AvalonChatTaskRef> = {}): AvalonChatTaskRef =>
    ({
      key,
      title,
      state: "doing",
      dueAt: "2026-12-11T00:00:00.000Z",
      dueAllDay: true,
      late: false,
      closedAt: null,
      steps: { done: 1, total: 2 },
      ...over,
    }) as AvalonChatTaskRef;

  it("says where it stands, under a header that names it, and follows the task as it changes", async () => {
    await setup();
    const pin = (task: AvalonChatTaskRef) => (
      <AvalonChatTaskPin
        environmentId={env}
        orgId={orgId}
        taskAtom={Atom.make<AvalonChatTaskRef | undefined>(task)}
        held={undefined}
        names={names}
        now={now}
      />
    );
    await using screen = await render(pin(ref()));
    const region = page.getByRole("region", { name: "The task this chat is about" });
    const link = region.getByRole("link");
    // Translated values come wrapped in invisible direction marks.
    const shown = () => link.element().textContent?.replace(/[⁦-⁩]/g, "");
    await vi.waitFor(() => expect(shown()).toMatch(/^W-12 · In progress · Due .+ · 1 of 2 steps$/));
    await expect.element(region.getByText(title)).not.toBeInTheDocument();
    await expect.element(link).toHaveAttribute("href", "/avalon/env-1/org-1/tasks?task=W-12");

    await screen.rerender(pin(ref({ late: true, dueAt: "2026-12-07T00:00:00.000Z" })));
    await expect.element(region.getByText(/Late, due /)).toBeVisible();
    await screen.rerender(pin(ref({ state: "done", closedAt: now.toISOString() })));
    await vi.waitFor(() => expect(shown()).toBe("W-12 · Done"));
  });

  it.each([
    ["waiting", { _tag: "person", personId: priya }, "Mark done", "done", "Waiting"],
    ["dropped", null, "Reopen", "open", "Dropped"],
  ] as const)(
    "Undo restores the %s task and reports its restored status",
    async (state, waitingOn, action, next, status) => {
      await setup();
      host.pin = { state, waitingOn, rev: 7 };
      await using _screen = await render(
        <AppAtomRegistryProvider>
          <ToastProvider>
            <AvalonChatTaskPin
              environmentId={env}
              orgId={orgId}
              taskAtom={Atom.make<AvalonChatTaskRef | undefined>(ref({ state }))}
              held={undefined}
              names={names}
              now={now}
            />
          </ToastProvider>
        </AppAtomRegistryProvider>,
      );
      await userEvent.click(page.getByRole("button", { name: `${action}: ${title}` }));
      await vi.waitFor(() => expect(host.pin).toEqual({ state: next, waitingOn: null, rev: 8 }));
      await userEvent.click(page.getByRole("button", { name: "Undo" }));
      await vi.waitFor(() => expect(host.pin).toEqual({ state, waitingOn, rev: 9 }));
      await expect.element(page.getByText(`${status}: ${title}`)).toBeVisible();
    },
  );

  it("names who holds it and the next step when the host sends them", async () => {
    await setup();
    await using _screen = await render(
      <AvalonChatTaskPin
        environmentId={env}
        orgId={orgId}
        taskAtom={Atom.make<AvalonChatTaskRef | undefined>(
          ref({ steps: { done: 1, total: 3 }, holderName: "Priya", nextStep: "Fire a tile" }),
        )}
        held={undefined}
        names={names}
        now={now}
      />,
    );
    const link = page
      .getByRole("region", { name: "The task this chat is about" })
      .getByRole("link");
    const shown = () => link.element().textContent?.replace(/[⁦-⁩]/g, "");
    await vi.waitFor(() =>
      expect(shown()).toMatch(
        /^W-12 · In progress · Priya · Due .+ · 1 of 3 stepsNext: Fire a tile$/,
      ),
    );
    await expect
      .element(link)
      .toHaveAccessibleName(/Priya · Due .+ · 1 of 3 steps · Next: Fire a tile$/);
  });

  it("opens the task beside the chat, or over it for a person who keeps the main view", async () => {
    for (const opensIn of ["side", "main"] as const) {
      await setup(null, opensIn);
      await page.viewport(1440, 900);
      await using _screen = await render(
        <div className="flex h-[600px] w-full">
          <AvalonChatWithPanel environmentId={env} orgId={`org-${opensIn}`}>
            <div className="flex flex-1 flex-col">
              <AvalonChatTaskPin
                environmentId={env}
                orgId={`org-${opensIn}`}
                taskAtom={Atom.make<AvalonChatTaskRef | undefined>(undefined)}
                held={ref()}
                names={names}
                now={now}
              />
            </div>
          </AvalonChatWithPanel>
        </div>,
        { router: `/avalon/env-1/org-${opensIn}/chat-task-w12` },
      );
      await userEvent.click(page.getByRole("link", { name: new RegExp(title) }));
      await expect.element(page.getByText("Task W-12")).toBeVisible();
      if (opensIn === "main")
        await expect.element(page.getByRole("button", { name: "Back to the chat" })).toBeVisible();
    }
  });
});
