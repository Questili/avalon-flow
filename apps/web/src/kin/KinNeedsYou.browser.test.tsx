import { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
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
    dismissCalls: [] as Array<unknown>,
    /** How the host answers Dismiss all: its counts, a failure, or held until released. */
    dismissAnswer: "ok" as "ok" | "socket" | "device" | "hold",
    release: () => {},
    dismissAllowed: true,
    /** The inbox as the host streams it; Dismiss all clears the questions on Rhea. */
    listeners: new Set<() => void>(),
    setWaiting(next: Array<unknown>) {
      this.waiting = next as typeof this.waiting;
      for (const listener of this.listeners) listener();
    },
  };
});
vi.mock(import("./kinClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const yes = Atom.make(true);
  const no = Atom.make(false);
  return {
    ...actual,
    kinClient: {
      ...actual.kinClient,
      // Told apart from every other command by useAtomCommand's stub below.
      asksDismissAll: {
        stub: "dismissAll",
        permissionAtom: () => (fixture.dismissAllowed ? yes : no),
      },
      askCard: (target: { readonly input: { readonly askId: string } }) =>
        Atom.make(() => {
          fixture.askReads.push(target.input.askId);
          return AsyncResult.success({ kind: "line" });
        }),
    },
  } as never;
});
vi.mock(import("./useKinHost"), async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    fixture.listeners.add(listener);
    return () => fixture.listeners.delete(listener);
  };
  return {
    ...(await importOriginal()),
    useKinHostAt: () => fixture.host as never,
    useKinInbox: () => {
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
          new EnvironmentAuthorizationError({ message: "no scope", requiredScope: "kin:chat" }),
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
vi.mock(import("./useKinMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinMoneySummary: (() => ({ state: { _tag: "loading" } })) as never,
  useKinLists: (() => ({ state: { _tag: "loading" } })) as never,
}));
vi.mock(import("./useKinAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinAttention: (() => null) as never,
  useKinAttentionHandle: (() => ({})) as never,
  // A host that doesn't stream the open list: the pane composes its rows as before.
  useKinOpen: (() => undefined) as never,
  useKinInboxShown: ((state: unknown) => state) as never,
}));
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevel: () => true,
}));

import "~/index.css";
import { render } from "../../test/render";
import { KinNeedsYou } from "./KinNeedsYou";

const needsYou = () => (
  <KinNeedsYou
    environmentId={EnvironmentId.make("env-ambermill")}
    orgId={KinOrgId.make("org-ambermill")}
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
    mine={[]}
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
