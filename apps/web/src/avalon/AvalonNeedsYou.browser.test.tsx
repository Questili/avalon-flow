import {
  EnvironmentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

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
    /** How the next reads of an ask's card answer, in turn; then the line a hidden ask reads as. */
    askAnswers: [] as Array<"socket" | "device">,
    dismissCalls: [] as Array<unknown>,
    /** How the host answers Dismiss all: its counts, a failure, or held until released. */
    dismissAnswer: "ok" as "ok" | "socket" | "device" | "hold",
    release: () => {},
    dismissAllowed: true,
    /** The live permission atom Dismiss all reads; a test takes it away while the dialog is open. */
    permission: null as unknown,
    /** The inbox as the host streams it; Dismiss all clears the questions on Rhea. */
    listeners: new Set<() => void>(),
    setWaiting(next: Array<unknown>) {
      this.waiting = next as typeof this.waiting;
      for (const listener of this.listeners) listener();
    },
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
    /** What the first page of attention holds. */
    facts: [] as Array<unknown>,
  };
});
// Where Work's own read stands for AvalonToday, which Try again moves on.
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
vi.mock(import("@t3tools/client-runtime/avalon/avalonRunCommand"), () => ({
  runAvalonCommand: (async () => {
    fixture.dueReads += 1;
    return fixture.dueAnswers.shift();
  }) as never,
}));
vi.mock(import("./useAvalonWork"), async (importOriginal) => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  const quiet = Atom.make(AsyncResult.initial());
  return {
    ...(await importOriginal()),
    avalonWorkLiveAtom: (() => quiet) as never,
    useAvalonWork: (() => useSyncExternalStore(work.subscribe, work.get)) as never,
    useAvalonWorkDirectory: (() => ({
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
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { fail } = await import("effect/Cause");
  const { EnvironmentAuthorizationError } = await import("@t3tools/contracts");
  const askCards = new Map<string, import("effect/reactivity").Atom.Atom<unknown>>();
  const no = Atom.make(false);
  const dismissPermission = Atom.make(true).pipe(Atom.keepAlive);
  fixture.permission = dismissPermission;
  return {
    ...actual,
    retryAvalonAccess: () => {
      fixture.accessRetries += 1;
      work.set({ _tag: "loading" });
    },
    avalonClient: {
      ...actual.avalonClient,
      // Told apart from every other command by useAtomCommand's stub below.
      asksDismissAll: {
        stub: "dismissAll",
        permissionAtom: () => (fixture.dismissAllowed ? dismissPermission : no),
      },
      // One atom per ask, as the real family keeps, so a refresh reads the same one again.
      askCard: (target: { readonly input: { readonly askId: string } }) =>
        askCards.get(target.input.askId) ??
        askCards
          .set(
            target.input.askId,
            Atom.make(() => {
              fixture.askReads.push(target.input.askId);
              const answer = fixture.askAnswers.shift();
              if (answer === "socket") return AsyncResult.failure(fail(new Error("socket closed")));
              if (answer === "device")
                return AsyncResult.failure(
                  fail(
                    new EnvironmentAuthorizationError({
                      message: "no scope",
                      requiredScope: `${STORED_ID.prefix}chat`,
                    }),
                  ),
                );
              return AsyncResult.success({ kind: "line" });
            }),
          )
          .get(target.input.askId)!,
    },
  } as never;
});
vi.mock(import("./useAvalonHost"), async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    fixture.listeners.add(listener);
    return () => fixture.listeners.delete(listener);
  };
  return {
    ...(await importOriginal()),
    useAvalonHostAt: () => fixture.host as never,
    useAvalonInbox: () => {
      const waiting = useSyncExternalStore(subscribe, () => fixture.waiting);
      return {
        host: fixture.host,
        state: {
          _tag: "ready",
          environmentId: "env-ambermill",
          inbox: { value: { chats: [], waiting } },
        },
        retry: () => {},
      } as never;
    },
  };
});
vi.mock(import("../state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { EnvironmentAuthorizationError } = await import("@t3tools/contracts");
  const dismissAll = async (input: unknown) => {
    fixture.dismissCalls.push(input);
    if (fixture.dismissAnswer === "socket")
      return AsyncResult.failure(Cause.fail(new Error("socket closed")));
    if (fixture.dismissAnswer === "device")
      return AsyncResult.failure(
        Cause.fail(
          new EnvironmentAuthorizationError({
            message: "no scope",
            requiredScope: `${STORED_ID.prefix}chat`,
          }),
        ),
      );
    if (fixture.dismissAnswer === "hold")
      await new Promise<void>((resolve) => {
        fixture.release = resolve;
      });
    // The host clears what waits on Rhea alone and keeps the owner-level bill for its card.
    const before = fixture.waiting.length;
    fixture.setWaiting(fixture.waiting.filter((item) => "askId" in item));
    return AsyncResult.success({ dismissed: before - fixture.waiting.length, skipped: 1 });
  };
  return {
    useAtomCommand: ((command: { readonly stub?: string }) =>
      command.stub === "dismissAll"
        ? dismissAll
        : async () => {
            throw new Error("unexpected command");
          }) as never,
  };
});
vi.mock(import("./useAvalonMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonMoneySummary: (() => ({
    state: fixture.money,
    refresh: () => {
      fixture.sideRefreshes += 1;
    },
  })) as never,
  useAvalonLists: (() => ({
    state: fixture.lists,
    refresh: () => {
      fixture.sideRefreshes += 1;
    },
  })) as never,
}));
vi.mock(import("./useAvalonAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonAttention: (() => null) as never,
  useAvalonAttentionRead: ((_target: unknown, _enabled: boolean, paged?: boolean) =>
    paged === true
      ? {
          value: {
            asOf: "2026-11-20T06:00:00.000Z",
            total: fixture.facts.length,
            facts: fixture.facts,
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
  useAvalonAttentionHandle: (() => ({})) as never,
  // A host that doesn't stream the open list: the pane composes its rows as before.
  useAvalonOpenRead: (() => ({
    value: undefined,
    state: { _tag: "ready" },
    retry: () => {},
  })) as never,
  useAvalonInboxShown: ((state: unknown) => state) as never,
}));
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => fixture.ownerLevel,
}));

import "~/index.css";
import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonNeedsYou } from "./AvalonNeedsYou";
import { AvalonToday, AvalonTodayDueSection, useAvalonTodayDue } from "./AvalonToday";
import { AvalonWaitingBody } from "./AvalonWaitingPage";
import { useAvalonMyDueTasks } from "./useAvalonPlaces";

const env = EnvironmentId.make("env-ambermill");
const org = AvalonOrgId.make("org-ambermill");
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
    facts: [],
    ownerLevel: true,
    ...change,
  });
};

const needsYou = (mine: Parameters<typeof AvalonNeedsYou>[0]["mine"] = ready) => (
  <AvalonNeedsYou
    environmentId={env}
    orgId={org}
    directory={
      {
        names: {
          people: new Map(),
          agents: new Map(),
          me: AvalonPersonId.make("rhea"),
          owner: AvalonPersonId.make("rhea"),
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

const questions = fixture.waiting;
/** Each Dismiss all test starts from the same inbox and a host that answers. */
const fresh = (answer: typeof fixture.dismissAnswer = "ok") => {
  fixture.setWaiting(questions);
  fixture.dismissCalls.length = 0;
  fixture.dismissAnswer = answer;
  fixture.dismissAllowed = true;
  fixture.host.connected = true;
  appAtomRegistry.set(fixture.permission as Atom.Writable<boolean>, true);
};

describe("Needs you on the web", () => {
  it("opens an ask whose chat isn't one of the viewer's in place, by its id", async () => {
    fixture.askReads.length = 0;
    await using screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /Record the Nimbus Hosting bill\?/ }));
    const dialog = page.getByRole("dialog", { name: "Record the Nimbus Hosting bill?" });
    await expect.element(dialog).toBeVisible();
    expect(fixture.askReads).toContain("ask-bill");
    expect(screen.router!.state.location.href).not.toContain("chat-finance-owner");
    expectAvalonScreenAccessible();
  });

  it("opens the chat on the waiting row's own card, not the chat's newest", async () => {
    await using screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /Approve this post\?/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        "/avalon/env-ambermill/org-ambermill/chat-chief?message=msg-post",
      ),
    );
  });

  it("an ask that didn't load says so in the dialog, and Try again reads it again", async () => {
    fixture.askReads.length = 0;
    fixture.askAnswers = ["socket"];
    // The dialog's Try again refreshes the app's registry, so the screen reads from it too.
    await using _screen = await render(
      <AppAtomRegistryProvider>{needsYou()}</AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: /Record the Nimbus Hosting bill\?/ }));
    const alert = page.getByRole("dialog").getByRole("alert");
    await expect.element(alert).toBeVisible();
    expect(alert.element().textContent).toBe(
      "Couldn't load this question. Check your connection to the server and try again.",
    );
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    const line = page.getByText(/^You can't open this question here\./);
    await expect.element(line).toBeVisible();
    // Focus stays on the frame that now holds the answer, inside the dialog.
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement?.textContent).toBe(line.element().textContent);
    expect(fixture.askReads.filter((id) => id === "ask-bill")).toHaveLength(2);
  });

  it("an ask the host won't give this person doesn't claim it is settled", async () => {
    fixture.askAnswers = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>{needsYou()}</AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: /Record the Nimbus Hosting bill\?/ }));
    const dialog = page.getByRole("dialog");
    await expect
      .element(
        dialog.getByText(
          "You can't open this question here. It may be settled already, or not shared with you.",
        ),
      )
      .toBeVisible();
    await expect
      .element(dialog.getByText("This question is already settled."))
      .not.toBeInTheDocument();
  });

  it("an ask this device's sign-in can't read says so, with nothing to retry", async () => {
    fixture.askAnswers = ["device"];
    await using _screen = await render(
      <AppAtomRegistryProvider>{needsYou()}</AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: /Record the Nimbus Hosting bill\?/ }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("This device isn't allowed to see this.")).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("asks first, says the count is only what is open now, then the host's own counts", async () => {
    fresh();
    await using _screen = await render(needsYou());
    const trigger = page.getByRole("button", { name: "Dismiss all questions" });
    await userEvent.click(trigger);
    const dialog = page.getByRole("alertdialog", { name: "Dismiss the questions waiting on you?" });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText(/You have 3 open questions now\./)).toBeVisible();
    await expect.element(dialog.getByText(/including anything that arrived since/)).toBeVisible();
    await expect.element(dialog.getByText(/Agents will see you dismissed them\./)).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(fixture.dismissCalls).toEqual([]);

    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("button", { name: "Dismiss", exact: true }));
    const said = page.getByRole("status").filter({ hasText: "Dismissed 2 questions." });
    await expect
      .element(said)
      .toHaveTextContent("Dismissed 2 questions. 1 stayed for its own answer.");
    expect(fixture.dismissCalls).toEqual([
      { environmentId: "env-ambermill", input: { orgId: "org-ambermill" } },
    ]);
    // What it dismissed leaves the pane; the one that stayed is still there to answer.
    await expect.element(page.getByText("Approve this post?")).not.toBeInTheDocument();
    await expect.element(page.getByText("Record the Nimbus Hosting bill?")).toBeVisible();
    // The trigger went with the rows; focus lands on what happened, not the page.
    await expect.element(trigger).not.toBeInTheDocument();
    await vi.waitFor(() => expect(document.activeElement).toBe(said.element()));
  });

  it("shows it is working while the host takes it, with nothing to press twice", async () => {
    fresh("hold");
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    const press = page.getByRole("button", { name: "Dismiss", exact: true });
    await userEvent.click(press);
    await expect.element(press).toBeDisabled();
    await expect.element(press).toHaveAttribute("aria-busy", "true");
    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fixture.release();
    await expect.element(page.getByText(/^Dismissed 2 questions\./)).toBeVisible();
  });

  it("keeps the dialog with Try again when the host didn't answer", async () => {
    fresh("socket");
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    await userEvent.click(page.getByRole("button", { name: "Dismiss", exact: true }));
    const dialog = page.getByRole("alertdialog");
    await expect
      .element(
        dialog.getByText(
          "Couldn't dismiss the questions. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    fixture.dismissAnswer = "ok";
    await userEvent.click(dialog.getByRole("button", { name: "Try again" }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(fixture.dismissCalls).toHaveLength(2);
  });

  it("says a device that may not dismiss can't, with only Cancel left", async () => {
    fresh("device");
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    await userEvent.click(page.getByRole("button", { name: "Dismiss", exact: true }));
    const dialog = page.getByRole("alertdialog");
    await expect
      .element(dialog.getByText("This device isn't allowed to dismiss questions."))
      .toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    await expect
      .element(dialog.getByRole("button", { name: "Dismiss", exact: true }))
      .not.toBeInTheDocument();
    await expect.element(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("stops offering Dismiss once access goes while the dialog is open, and Cancel keeps focus in the pane", async () => {
    fresh();
    await using _screen = await render(
      <AppAtomRegistryProvider>{needsYou()}</AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    const dialog = page.getByRole("alertdialog");
    await expect
      .element(dialog.getByRole("button", { name: "Dismiss", exact: true }))
      .toBeVisible();
    act(() => appAtomRegistry.set(fixture.permission as Atom.Writable<boolean>, false));
    await expect.element(dialog.getByText("You can't dismiss these questions.")).toBeVisible();
    await expect
      .element(dialog.getByRole("button", { name: "Dismiss", exact: true }))
      .not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(fixture.dismissCalls).toEqual([]);
    // The button that opened it went with the access; focus stays in the pane, not the page.
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Needs attention"),
    );
  });

  it("says why it can't dismiss while offline, with Cancel still there", async () => {
    fresh();
    fixture.host.connected = false;
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    const dialog = page.getByRole("alertdialog");
    await expect
      .element(dialog.getByText("You're offline. You can dismiss them once you're back online."))
      .toBeVisible();
    await expect
      .element(dialog.getByRole("button", { name: "Dismiss", exact: true }))
      .toBeDisabled();
    await expect.element(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
    fixture.host.connected = true;
  });

  it("offers no Dismiss all to a session that may not use it", async () => {
    fresh();
    fixture.dismissAllowed = false;
    await using _screen = await render(needsYou());
    await expect.element(page.getByText("Approve this post?")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Dismiss all questions" }))
      .not.toBeInTheDocument();
  });
});

/** The opening screen's own read of your tasks due today, as AvalonToday wires it. */
function TodayWithDueTasks() {
  return needsYou(
    useAvalonMyDueTasks({ environmentId: env, orgId: org }, AvalonPersonId.make("rhea"), 1),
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
        Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "Not yours." })),
      ),
    ];
    await using _screen = await render(<TodayWithDueTasks />);
    await expect.element(page.getByText("You don't have access to this.")).toBeVisible();
    await expect.element(page.getByText("An owner can change what you see.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("The opening screen before Work answers", () => {
  it("says Work didn't load instead of the empty fallback, and Try again reads it again", async () => {
    fixture.accessRetries = 0;
    work.set({ _tag: "failed" });
    await using _screen = await render(
      <AvalonToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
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
      <AvalonToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect.element(page.getByText("No chat open")).toBeVisible();
  });
});

describe("The opening screen's Money row", () => {
  it("opens what Money wants looked at in one step, and Back returns to Chats", async () => {
    setup({ outline: { open: 2, money: 2, moneyUrgent: false } });
    fixture.dueAnswers = [AsyncResult.success({ records: [], total: 0 })];
    work.set({ _tag: "ready", stale: false, live: { seq: 1, lists: {}, unlisted: 0, unnamed: 0 } });
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );

    await userEvent.click(page.getByRole("button", { name: /Money.*2 things need attention/ }));

    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(`/avalon/${env}/${org}/money?money=look`),
    );
    screen.router!.history.back();
    await vi.waitFor(() => expect(screen.router!.state.location.href).toBe("/avalon"));
  });

  it("opens Money itself from a goal behind, which what Money wants looked at doesn't list", async () => {
    setup({
      facts: [
        {
          sense: "goal_behind",
          family: "goals",
          key: "goal_behind:g-1",
          subject: { kind: "record", key: "GOAL-1", title: "Revenue this quarter" },
          scope: {},
          since: "2026-11-18T06:00:00.000Z",
          consequence: "Behind its line by 12%",
          actor: { _tag: "owner" },
          sensitive: true,
          wake: "sweep",
          handled: null,
        },
      ],
    });
    fixture.dueAnswers = [AsyncResult.success({ records: [], total: 0 })];
    work.set({ _tag: "ready", stale: false, live: { seq: 1, lists: {}, unlisted: 0, unnamed: 0 } });
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );

    await userEvent.click(page.getByRole("button", { name: /^Revenue this quarter/ }));

    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(`/avalon/${env}/${org}/money`),
    );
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
      <AvalonToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect.element(page.getByText("This device isn't allowed to see this.")).toBeVisible();
    await expect.element(page.getByText("No chat open")).not.toBeInTheDocument();
  });

  it("says Work didn't load when a held Work can't start your tasks' read, and Try again reads Work", async () => {
    setup();
    work.set({ _tag: "ready", live: {}, stale: true });
    await using _screen = await render(
      <AvalonToday environmentId={env} orgId={org} fallback={<p>No chat open</p>} />,
    );
    await expect.element(page.getByText(/^Couldn't load what needs attention\./)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.accessRetries).toBe(1);
  });
});

function Landing(props: { readonly above?: ReactNode }) {
  const due = useAvalonTodayDue({ environmentId: env, orgId: org });
  return (
    <div className="flex h-[800px] flex-col overflow-y-auto">
      <AvalonWaitingBody
        environmentId={env}
        orgId={org}
        showHeading
        hideEmptyOnNarrow
        above={props.above}
        emptyDescription="Nothing waiting on you right now. Pick a chat or Space from the sidebar."
        hasBelowItems={due.shows}
        below={<AvalonTodayDueSection environmentId={env} orgId={org} due={due} />}
      />
    </div>
  );
}

describe("The /avalon landing view", () => {
  it("shows Waiting on you directly and Due today tasks below when present", async () => {
    setup();
    fixture.dueAnswers = [AsyncResult.success({ records: [dueToday], total: 1 })];
    work.set({ _tag: "ready", stale: false, live: { seq: 1, lists: {}, unlisted: 0, unnamed: 0 } });
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <Landing />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await expect.element(page.getByRole("heading", { name: /Waiting on you/ })).toBeVisible();
    await expect.element(page.getByText(/Approve this post\?/)).toBeVisible();
    await expect.element(page.getByRole("heading", { name: /Due today/ })).toBeVisible();
    await expect.element(page.getByText("Send the Ambermill brief")).toBeVisible();
    await expect.element(page.getByText("All caught up")).not.toBeInTheDocument();
  });

  it("shows Due today instead of All caught up when only tasks are due", async () => {
    setup({ waiting: [] });
    fixture.dueAnswers = [AsyncResult.success({ records: [dueToday], total: 1 })];
    work.set({ _tag: "ready", stale: false, live: { seq: 1, lists: {}, unlisted: 0, unnamed: 0 } });
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <Landing />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await expect.element(page.getByText("Send the Ambermill brief")).toBeVisible();
    await expect.element(page.getByText("All caught up")).not.toBeInTheDocument();
  });

  it("claims nothing is waiting only once your due tasks have loaded", async () => {
    setup({ waiting: [] });
    fixture.dueAnswers = [
      AsyncResult.failure(Cause.fail(new Error("socket closed"))),
      AsyncResult.success({ records: [], total: 0 }),
    ];
    work.set({ _tag: "ready", stale: false, live: { seq: 1, lists: {}, unlisted: 0, unnamed: 0 } });
    const { innerWidth, innerHeight } = window;
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(1280, 800);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <Landing />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await expect.element(page.getByText(/^Couldn't load your tasks due today\./)).toBeVisible();
    await expect.element(page.getByText("All caught up")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByText("All caught up")).toBeVisible();
  });

  it("keeps the first-run card on a phone when caught up, and the empty state on desktop only", async () => {
    setup({ waiting: [] });
    fixture.dueAnswers = [AsyncResult.success({ records: [], total: 0 })];
    work.set({ _tag: "ready", stale: false, live: { seq: 1, lists: {}, unlisted: 0, unnamed: 0 } });
    const { innerWidth, innerHeight } = window;
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(1280, 800);
    const landing = (above: ReactNode) => (
      <AppAtomRegistryProvider>
        <Landing above={above} />
      </AppAtomRegistryProvider>
    );
    await using screen = await render(landing(<section aria-label="Set up your workspace" />), {
      router: "/avalon",
    });
    const card = page.getByRole("region", { name: "Set up your workspace" });
    await expect.element(page.getByText("All caught up")).toBeVisible();
    await expect
      .element(
        page.getByText("Nothing waiting on you right now. Pick a chat or Space from the sidebar."),
      )
      .toBeVisible();
    await page.viewport(390, 844);
    await expect.element(page.getByText("All caught up")).not.toBeVisible();
    await expect.element(card).toBeInTheDocument();
    expect(card.element().checkVisibility()).toBe(true);
    // Dismissed, it leaves no gap over the chat list.
    await screen.rerender(landing(null));
    expect(
      screen.container.querySelector(".overflow-y-auto")?.firstElementChild?.clientHeight,
    ).toBe(0);
  });
});
