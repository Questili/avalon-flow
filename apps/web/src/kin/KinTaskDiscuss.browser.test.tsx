import {
  EnvironmentId,
  KinChatId,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  type KinChatOpensIn,
  type KinChatTaskRef,
  type KinTaskDiscussion,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  opensIn: "side" as KinChatOpensIn,
  calls: [] as Array<Record<string, unknown>>,
  answer: null as unknown,
  inbox: [] as Array<{ readonly chatId: string; readonly unread: number }>,
}));

vi.mock(import("./useKinChatOpensIn"), () => ({ useKinChatOpensIn: () => host.opensIn }));
vi.mock(import("./KinWorkItemSheet"), () => ({
  KinWorkItemSheet: ((props: { readonly itemKey: string }) => <p>Task {props.itemKey}</p>) as never,
}));
vi.mock(import("./kinClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const inbox = Atom.make(() =>
    AsyncResult.success({
      value: {
        chats: host.inbox.map((one) => ({ ...one, lastMessage: null })),
      },
      live: true,
      savedAt: null,
    }),
  );
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      inbox: () => inbox,
      workDiscuss: {
        label: "test:workDiscuss",
        permissionAtom: () => allowed,
        run: commandRun(async (_registry: unknown, value: { readonly input: unknown }) => {
          host.calls.push(value.input as Record<string, unknown>);
          return AsyncResult.success(host.answer);
        }),
      },
    } as never,
  };
});

import "~/index.css";
import type { AnyRouter } from "@tanstack/react-router";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinChatWithPanel } from "./KinSidePanel";
import { KinChatTaskPin } from "./KinChatTaskPin";
import { KinTaskDiscussCard, KinTaskRowChat } from "./KinTaskDiscuss";

// Northwind Bakery, invented: Rhea reads, Priya and Daniel are on the task.
const env = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");
const rhea = KinPersonId.make("rhea");
const priya = KinPersonId.make("priya");
const daniel = KinPersonId.make("daniel");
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
const key = KinRecordKey.make("W-12");
const title = "Invented: finalise the cake order form";
const member = (personId: KinPersonId, name: string) => ({
  principal: { _tag: "person" as const, personId },
  name,
});
const people = [member(rhea, "Rhea"), member(priya, "Priya"), member(daniel, "Daniel")];
const taskChat = KinChatId.make("chat-task-w12");
const discussed = (over: Partial<KinTaskDiscussion> = {}): KinTaskDiscussion =>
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
  }) as KinTaskDiscussion;
const teammates = {
  leads: [],
  people: [
    {
      principal: { _tag: "person" as const, personId: priya },
      name: "Priya",
      avatar: { kind: "person" as const, seed: "person:priya" },
      line: null,
      current: false,
    },
  ],
} as never;

function setup(answer: unknown = null, opensIn: KinChatOpensIn = "side") {
  host.calls = [];
  host.answer = answer;
  host.opensIn = opensIn;
  host.inbox = [];
}

const card = (item: Partial<Parameters<typeof KinTaskDiscussCard>[0]["item"]>) => (
  <AppAtomRegistryProvider>
    <KinTaskDiscussCard
      environmentId={env}
      orgId={orgId}
      item={{ key, title, state: "doing", discussion: discussed(), ...item }}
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
    setup({ _tag: "chat", chat: { chatId: taskChat }, created: true });
    await page.viewport(1440, 900);
    await using screen = await render(
      card({ discussion: { chatId: null, unread: 0, lastMessage: null, members: people } }),
      { router: "/kin/env-1/org-1/tasks" },
    );
    const open = page.getByRole("button", { name: "Discuss with Priya and Daniel" });
    await expect.element(page.getByText("Start a chat with Priya and Daniel.")).toBeVisible();
    await userEvent.click(open);
    await vi.waitFor(() => expect(at(screen)).toBe("/kin/env-1/org-1/chat-task-w12"));
    expect(host.calls).toEqual([{ orgId, key }]);
  });

  it("with a chat: the newest line, its file and how many are new, opening the chat itself", async () => {
    setup();
    host.inbox = [{ chatId: taskChat, unread: 2 }];
    await using screen = await render(card({}), { router: "/kin/env-1/org-1/tasks" });
    await expect.element(page.getByText("2 new")).toBeVisible();
    await expect.element(page.getByText("Priya", { exact: true })).toBeVisible();
    await expect
      .element(page.getByText("Invented: could the summary move above the time picker?"))
      .toBeVisible();
    await expect.element(page.getByText("confirm-step.png")).toBeVisible();
    await expect.element(page.getByText("You, Priya and Daniel")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Discuss: 2 new. Open the chat" }));
    await vi.waitFor(() => expect(at(screen)).toBe("/kin/env-1/org-1/chat-task-w12"));
    // Already in it: no call to the host, the chat just opens.
    expect(host.calls).toEqual([]);
  });

  it("only the reader on it: opens their agent's chat, or a two-person chat with a teammate", async () => {
    setup({
      _tag: "solo",
      agentChatId: KinChatId.make("chat-rhea-milo"),
      agentId: "milo",
      task: {},
    });
    const solo = { chatId: null, unread: 0, lastMessage: null, members: [member(rhea, "Rhea")] };
    {
      await using screen = await render(card({ discussion: solo }), {
        router: "/kin/env-1/org-1/tasks",
      });
      await expect.element(page.getByText(/No teammate is on this task yet/)).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Your agent" }));
      await vi.waitFor(() => expect(at(screen)).toBe("/kin/env-1/org-1/chat-rhea-milo"));
    }
    setup({ _tag: "chat", chat: { chatId: taskChat }, created: true });
    await using screen = await render(card({ discussion: solo }), {
      router: "/kin/env-1/org-1/tasks",
    });
    await userEvent.click(page.getByRole("button", { name: "A teammate" }));
    await userEvent.click(page.getByRole("menuitem", { name: /Priya/ }));
    await vi.waitFor(() => expect(at(screen)).toBe("/kin/env-1/org-1/chat-task-w12"));
    expect(host.calls).toEqual([{ orgId, key, withPersonId: priya }]);
  });

  it("a dropped task: its chat stays to read, and none is started for one without", async () => {
    setup();
    {
      await using _screen = await render(card({ state: "dropped" }));
      await expect
        .element(page.getByText("This task was dropped. Its chat stays to read."))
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

  it("a reader who sees the task but isn't in its chat joins it by opening it", async () => {
    setup({ _tag: "chat", chat: { chatId: taskChat }, created: false });
    await using screen = await render(
      card({
        discussion: discussed({ members: [member(priya, "Priya"), member(daniel, "Daniel")] }),
      }),
      { router: "/kin/env-1/org-1/tasks" },
    );
    await expect
      .element(page.getByText("You're not in this chat yet. Opening it adds you."))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Discuss: open the chat" }));
    await vi.waitFor(() => expect(at(screen)).toBe("/kin/env-1/org-1/chat-task-w12"));
    expect(host.calls).toEqual([{ orgId, key }]);
  });
});

describe("a task row's unread pill", () => {
  it("shows what is new and jumps straight to the chat; nothing new shows nothing", async () => {
    setup();
    host.inbox = [{ chatId: taskChat, unread: 3 }];
    const row = (discussion: KinTaskDiscussion | undefined) => (
      <AppAtomRegistryProvider>
        <KinTaskRowChat
          environmentId={env}
          orgId={orgId}
          taskKey={key}
          title={title}
          discussion={discussion}
          names={names}
        />
      </AppAtomRegistryProvider>
    );
    {
      await using _quiet = await render(row(undefined));
      await expect.element(page.getByRole("button")).not.toBeInTheDocument();
    }
    await using screen = await render(row(discussed()), { router: "/kin/env-1/org-1/tasks" });
    const pill = page.getByRole("button", { name: `3 new in the chat about ${title}` });
    await expect.element(pill).toHaveTextContent("3");
    await userEvent.click(pill);
    await vi.waitFor(() => expect(at(screen)).toBe("/kin/env-1/org-1/chat-task-w12"));
  });
});

describe("the task pinned on top of its chat", () => {
  const ref = (over: Partial<KinChatTaskRef> = {}): KinChatTaskRef =>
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
    }) as KinChatTaskRef;

  it("says where it stands and follows the task as it changes", async () => {
    setup();
    const pin = (task: KinChatTaskRef) => (
      <KinChatTaskPin environmentId={env} orgId={orgId} task={task} names={names} now={now} />
    );
    await using screen = await render(pin(ref()));
    const region = page.getByRole("region", { name: "The task this chat is about" });
    await expect.element(region.getByText(title)).toBeVisible();
    await expect.element(region.getByText(/^In progress · Due .+ · 1 of 2 steps$/)).toBeVisible();
    await expect
      .element(region.getByRole("link"))
      .toHaveAttribute("href", "/kin/env-1/org-1/tasks?task=W-12");

    await screen.rerender(pin(ref({ late: true, dueAt: "2026-12-07T00:00:00.000Z" })));
    await expect.element(region.getByText(/Late, due /)).toBeVisible();
    await screen.rerender(pin(ref({ state: "done", closedAt: now.toISOString() })));
    await expect.element(region.getByText(/^Done · 1 of 2 steps$/)).toBeVisible();
  });

  it("opens the task beside the chat, or over it for a person who keeps the main view", async () => {
    for (const opensIn of ["side", "main"] as const) {
      setup(null, opensIn);
      await page.viewport(1440, 900);
      await using _screen = await render(
        <div className="flex h-[600px] w-full">
          <KinChatWithPanel environmentId={env} orgId={`org-${opensIn}`}>
            <div className="flex flex-1 flex-col">
              <KinChatTaskPin
                environmentId={env}
                orgId={`org-${opensIn}`}
                task={ref()}
                names={names}
                now={now}
              />
            </div>
          </KinChatWithPanel>
        </div>,
        { router: `/kin/env-1/org-${opensIn}/chat-task-w12` },
      );
      await userEvent.click(page.getByRole("link", { name: new RegExp(title) }));
      await expect.element(page.getByText("Task W-12")).toBeVisible();
      if (opensIn === "main")
        await expect.element(page.getByRole("button", { name: "Back to the chat" })).toBeVisible();
    }
  });
});
