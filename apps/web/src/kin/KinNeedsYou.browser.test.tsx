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
    read: { _tag: "ready" } as { _tag: string; cause?: unknown },
    retries: 0,
    connected: true,
  };
});
vi.mock(import("./kinClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    ...actual,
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
  useKinHostAt: () => ({ ...fixture.host, connected: fixture.connected }) as never,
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
  useKinNeedsRead: (() => ({
    state: fixture.read,
    retry: () => {
      fixture.retries += 1;
    },
  })) as never,
}));
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevel: () => true,
}));

import "~/index.css";
import { act, fakeTimers, render } from "../../test/render";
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

const setup = (read: { _tag: string; cause?: unknown } = { _tag: "ready" }, connected = true) => {
  fixture.read = read;
  fixture.retries = 0;
  fixture.connected = connected;
};

describe("Needs you on the web", () => {
  it("opens an ask whose chat isn't one of the viewer's in place, by its id", async () => {
    setup();
    fixture.askReads.length = 0;
    await using screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /Record the Nimbus Hosting bill\?/ }));
    const dialog = page.getByRole("dialog", { name: "Record the Nimbus Hosting bill?" });
    await expect.element(dialog).toBeVisible();
    expect(fixture.askReads).toContain("ask-bill");
    expect(screen.router!.state.location.href).not.toContain("chat-finance-owner");
  });

  it("opens the chat on the waiting row's own card, not the chat's newest", async () => {
    setup();
    await using screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: /Approve this post\?/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        "/kin/env-ambermill/org-ambermill/chat-chief?message=msg-post",
      ),
    );
  });

  it("says a failed read failed, with Try again that reads it again, not that nothing needs you", async () => {
    setup({ _tag: "failed", cause: new Error("socket closed") });
    await using screen = await render(needsYou());
    await expect
      .element(
        page
          .getByRole("alert")
          .getByText(
            "Couldn't load what needs attention. Check your connection to the server and try again.",
          ),
      )
      .toBeVisible();
    await expect
      .element(page.getByText("Nothing needs attention right now."))
      .not.toBeInTheDocument();
    await expect.element(page.getByText(/Approve this post/)).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.retries).toBe(1);
    expect(screen.container).toBeTruthy();
  });

  it("says a refusal plainly, with who can change it and nothing to retry", async () => {
    setup({ _tag: "refused" });
    await using _screen = await render(needsYou());
    await expect.element(page.getByText("You don't have access to this.")).toBeVisible();
    await expect
      .element(page.getByText("The owner or a co-owner can change what you see."))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("says offline while this device has no connection, not a failure", async () => {
    setup({ _tag: "failed", cause: new Error("socket closed") }, false);
    await using _screen = await render(needsYou());
    await expect.element(page.getByText("You're offline")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("holds placeholders, then says it is loading, then that it is slow with Try again", async () => {
    setup();
    await using screen = await render(needsYou());
    using _timers = fakeTimers();
    fixture.read = { _tag: "loading" };
    await screen.rerender(needsYou());
    const loading = page.getByRole("status", { name: "Loading what needs attention…" });
    await expect.element(loading).toBeInTheDocument();
    await expect.element(page.getByText("Loading what needs attention…")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTime(1_500));
    await expect.element(page.getByText("Loading what needs attention…")).toBeVisible();
    await act(() => vi.advanceTimersByTime(8_500));
    await expect.element(page.getByText("This is taking longer than usual.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(fixture.retries).toBe(1);
    // Trying again starts the words over.
    await expect
      .element(page.getByText("This is taking longer than usual."))
      .not.toBeInTheDocument();
  });
});
