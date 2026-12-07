import { EnvironmentId, KinChatError, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// Ambermill, invented: Rhea's Chief of staff waits on her for a post, then a proposal, in one chat.
const fixture = vi.hoisted(() => {
  const waiting = (waitingId: string, messageId: string, question: string, at: string) => ({
    waitingId,
    orgId: "org-ambermill",
    personId: "rhea",
    chatId: "chat-chief",
    messageId,
    widgetId: `widget-${waitingId}`,
    reason: "question",
    question,
    createdAt: at,
    resolvedAt: null,
    resolution: null,
  });
  return {
    host: {
      _tag: "host",
      environmentId: "env-ambermill",
      connected: true,
      probe: {
        _tag: "ready",
        orgs: {
          orgs: [
            {
              orgId: "org-ambermill",
              agents: [{ agentId: "agent-chief", displayName: "Chief of staff", retired: false }],
            },
          ],
          me: [{ orgId: "org-ambermill", personId: "rhea" }],
        },
      },
    },
    waiting: [
      waiting("w-post", "msg-post", "Approve this post?", "2026-11-20T06:23:00.000Z"),
      waiting("w-proposal", "msg-proposal", "Approve this proposal?", "2026-11-20T06:25:00.000Z"),
      // Finance's owner-level ask, its card in Finance's chat with the owner, not one of Rhea's.
      {
        ...waiting(
          "w-bill",
          "msg-bill",
          "Record the Nimbus Hosting bill?",
          "2026-11-20T06:27:00.000Z",
        ),
        chatId: "chat-finance-owner",
        askId: "ask-bill",
      },
    ],
    askReads: [] as Array<string>,
    /** What the host answers each read of your tasks due today, in turn. */
    dueAnswers: [] as Array<unknown>,
    /** The owner or a co-owner; else a teammate, whose pane is what's on them. */
    ownerLevel: true,
    dueReads: 0,
    accessRetries: 0,
    /** Money kept from this viewer by default: no row, and no gap. */
    money: { _tag: "refused" } as unknown,
    lists: { _tag: "ready", value: { lists: [] } } as unknown,
    sideRefreshes: 0,
    /** The whole list See all asks for. */
    full: { value: null, state: { _tag: "loading" } } as { value: unknown; state: unknown },
    fullRetries: 0,
    /** The host's count past the first page; See all shows once there is more. */
    outline: undefined as unknown,
  };
});
// Where Work's own read stands for KinToday, which Try again moves on.
const work = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const held = { state: { _tag: "loading" } as unknown };
  return {
    get: () => held.state,
    set: (next: unknown) => {
      held.state = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock(import("@t3tools/client-runtime/kin/kinRunCommand"), () => ({
  runKinCommand: (async () => {
    fixture.dueReads += 1;
    return fixture.dueAnswers.shift();
  }) as never,
}));
vi.mock(import("./useKinWork"), async (importOriginal) => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  const quiet = Atom.make(AsyncResult.initial());
  return {
    ...(await importOriginal()),
    kinWorkLiveAtom: (() => quiet) as never,
    useKinWork: (() => useSyncExternalStore(work.subscribe, work.get)) as never,
    useKinWorkDirectory: (() => ({
      names: {
        people: new Map(),
        agents: new Map(),
        me: "rhea",
        owner: "rhea",
        zone: "UTC",
      },
    })) as never,
  };
});
vi.mock(import("./kinClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    ...actual,
    retryKinAccess: () => {
      fixture.accessRetries += 1;
      work.set({ _tag: "loading" });
    },
    kinClient: {
      ...actual.kinClient,
      askCard: (target: { readonly input: { readonly askId: string } }) =>
        Atom.make(() => {
          fixture.askReads.push(target.input.askId);
          return AsyncResult.success({ kind: "line" });
        }),
    },
  } as never;
});
vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHostAt: () => fixture.host as never,
  useKinInbox: () =>
    ({
      host: fixture.host,
      state: {
        _tag: "ready",
        environmentId: "env-ambermill",
        inbox: { value: { chats: [], waiting: fixture.waiting } },
      },
      retry: () => {},
    }) as never,
}));
vi.mock(import("./useKinMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinMoneySummary: (() => ({
    state: fixture.money,
    refresh: () => {
      fixture.sideRefreshes += 1;
    },
  })) as never,
  useKinLists: (() => ({
    state: fixture.lists,
    refresh: () => {
      fixture.sideRefreshes += 1;
    },
  })) as never,
}));
vi.mock(import("./useKinAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinAttention: (() => null) as never,
  useKinAttentionRead: ((_target: unknown, _enabled: boolean, paged?: boolean) =>
    paged === true
      ? {
          value: {
            asOf: "2026-11-20T06:00:00.000Z",
            total: 0,
            facts: [],
            ...(fixture.outline === undefined ? {} : { outline: fixture.outline }),
          },
          state: { _tag: "ready" },
          retry: () => {},
        }
      : {
          ...fixture.full,
          retry: () => {
            fixture.fullRetries += 1;
          },
        }) as never,
  useKinAttentionHandle: (() => ({})) as never,
  // A host that doesn't stream the open list: the pane composes its rows as before.
  useKinOpenRead: (() => ({
    value: undefined,
    state: { _tag: "ready" },
    retry: () => {},
  })) as never,
  useKinInboxShown: ((state: unknown) => state) as never,
}));
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevel: () => fixture.ownerLevel,
}));

import "~/index.css";
import { render } from "../../test/render";
import { KinNeedsYou } from "./KinNeedsYou";
import { KinToday } from "./KinToday";
import { useKinMyDueTasks } from "./useKinPlaces";

const env = EnvironmentId.make("env-ambermill");
const org = KinOrgId.make("org-ambermill");
const ready = { records: [], state: { _tag: "ready" }, retry: () => {} } as const;
const waitingAtFirst = [...fixture.waiting];

const setup = (change: Partial<typeof fixture> = {}) => {
  Object.assign(fixture, {
    waiting: [...waitingAtFirst],
    money: { _tag: "refused" },
    lists: { _tag: "ready", value: { lists: [] } },
    sideRefreshes: 0,
    full: { value: null, state: { _tag: "loading" } },
    fullRetries: 0,
    accessRetries: 0,
    outline: undefined,
    ownerLevel: true,
    ...change,
  });
};

const needsYou = (mine: Parameters<typeof KinNeedsYou>[0]["mine"] = ready) => (
  <KinNeedsYou
    environmentId={env}
    orgId={org}
    directory={
      {
        names: {
          people: new Map(),
          agents: new Map(),
          me: KinPersonId.make("rhea"),
          owner: KinPersonId.make("rhea"),
          zone: "UTC",
        },
      } as never
    }
    mine={mine}
    onOpenTask={() => {}}
    onOpenList={() => {}}
    onOpenMoney={() => {}}
  />
);

describe("Needs you on the web", () => {
  it("opens an ask whose chat isn't one of the viewer's in place, by its id", async () => {
    fixture.askReads.length = 0;
    await using screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /Record the Nimbus Hosting bill\?/ }));
    const dialog = page.getByRole("dialog", { name: "Record the Nimbus Hosting bill?" });
    await expect.element(dialog).toBeVisible();
    expect(fixture.askReads).toContain("ask-bill");
    expect(screen.router!.state.location.href).not.toContain("chat-finance-owner");
  });

  it("opens the chat on the waiting row's own card, not the chat's newest", async () => {
    await using screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /Approve this post\?/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        "/kin/env-ambermill/org-ambermill/chat-chief?message=msg-post",
      ),
    );
  });
});

/** The opening screen's own read of your tasks due today, as KinToday wires it. */
function TodayWithDueTasks() {
  return needsYou(
    useKinMyDueTasks({ environmentId: env, orgId: org }, KinPersonId.make("rhea"), 1),
  );
}

const dueToday = {
  recordId: "rec-brief",
  orgId: "org-ambermill",
  key: "W-7",
  title: "Send the Ambermill brief",
  state: "open",
  waitingOn: null,
  owner: { _tag: "person", personId: "rhea" },
  category: null,
  side: "ours",
  dueAt: "2026-11-20T06:00:00.000Z",
  dueAllDay: false,
  late: true,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-19T08:00:00.000Z",
  updatedAt: "2026-11-19T08:00:00.000Z",
  closedAt: null,
};

describe("Needs you when its read fails", () => {
  it("says your tasks didn't load, and Try again reads them again", async () => {
    fixture.dueReads = 0;
    fixture.dueAnswers = [
      AsyncResult.failure(Cause.fail(new Error("socket closed"))),
      AsyncResult.success({
        records: [dueToday],
        total: 1,
        nextCursor: null,
        seq: 1,
        asOf: "2026-11-20T06:30:00.000Z",
      }),
    ];
    await using _screen = await render(<TodayWithDueTasks />);
    await expect
      .element(
        page.getByText(
          "Couldn't load what needs attention. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    expect(fixture.dueReads).toBe(1);
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByText("Send the Ambermill brief")).toBeVisible();
    expect(fixture.dueReads).toBe(2);
    // Focus stays on the frame that now holds the rows.
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement?.textContent).toContain("Send the Ambermill brief");
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("says plainly when the host refuses, with nothing to retry", async () => {
    fixture.dueAnswers = [
      AsyncResult.failure(
        Cause.fail(new KinChatError({ reason: "not_allowed", message: "Not yours." })),
      ),
    ];
    await using _screen = await render(<TodayWithDueTasks />);
    await expect.element(page.getByText("You don't have access to this.")).toBeVisible();
    await expect
      .element(page.getByText("The owner or a co-owner can change what you see."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("The opening screen before Work answers", () => {
  it("says Work didn't load instead of the empty fallback, and Try again reads it again", async () => {
    fixture.accessRetries = 0;
    work.set({ _tag: "failed" });
    await using _screen = await render(
      <KinToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect
      .element(
        page.getByText(
          "Couldn't load what needs attention. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByText("No chat open")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.accessRetries).toBe(1);
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    // The same frame stays while Work reads again, so focus isn't back at the page.
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("keeps the fallback for someone who can't read Work", async () => {
    work.set({ _tag: "refused" });
    await using _screen = await render(
      <KinToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect.element(page.getByText("No chat open")).toBeVisible();
  });
});

describe("Needs you when only part of it is in", () => {
  it("says See all couldn't bring the rest, keeps the first rows, and Try again reads the rest", async () => {
    setup({
      outline: { open: 9, money: 0, moneyUrgent: false },
      full: { value: null, state: { _tag: "failed", cause: new Error("socket closed") } },
    });
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /See all/ }));
    await expect
      .element(
        page.getByText(
          "Only the first few are shown. Couldn't load the rest. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByText("Approve this post?")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.fullRetries).toBe(1);
  });

  it("doesn't say nothing needs attention while a read its rows come from failed", async () => {
    setup({ waiting: [], money: { _tag: "failed", cause: new Error("socket closed") } });
    await using _screen = await render(needsYou());
    await expect
      .element(
        page.getByText(
          "Some of this didn't load, so items may be missing. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    await expect
      .element(page.getByText("Nothing needs attention right now."))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.sideRefreshes).toBe(1);
  });

  it("says nothing needs attention when money is only kept from this viewer", async () => {
    setup({ waiting: [] });
    await using _screen = await render(needsYou());
    await expect.element(page.getByText("Nothing needs attention right now.")).toBeVisible();
  });
});

describe("A teammate's pane", () => {
  it("is never blank: it says it is loading under On me, then that nothing is on them", async () => {
    setup({ ownerLevel: false, waiting: [] });
    await using screen = await render(
      needsYou({ records: null, state: { _tag: "loading" }, retry: () => {} } as never),
    );
    await expect.element(page.getByRole("heading", { name: "On me" })).toBeVisible();
    await expect.element(page.getByRole("status")).toBeInTheDocument();
    await screen.rerender(needsYou());
    await expect.element(page.getByText("Nothing on you needs action today.")).toBeVisible();
  });
});

describe("The opening screen when Work can't be read", () => {
  it("tells a device whose sign-in can't read Work so, instead of the fallback", async () => {
    setup();
    work.set({ _tag: "refused", device: true });
    await using _screen = await render(
      <KinToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect.element(page.getByText("This device isn't allowed to see this.")).toBeVisible();
    await expect.element(page.getByText("No chat open")).not.toBeInTheDocument();
  });

  it("says Work didn't load when a held Work can't start your tasks' read, and Try again reads Work", async () => {
    setup();
    work.set({ _tag: "ready", live: {}, stale: true });
    await using _screen = await render(
      <KinToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect.element(page.getByText(/^Couldn't load what needs attention\./)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.accessRetries).toBe(1);
  });
});
