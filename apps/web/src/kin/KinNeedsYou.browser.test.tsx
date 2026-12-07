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
    dismissFails: false,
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
vi.mock(import("../state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  return {
    useAtomCommand: (() => async (input: unknown) => {
      fixture.dismissCalls.push(input);
      return fixture.dismissFails
        ? AsyncResult.failure(Cause.fail(new Error("socket closed")))
        : AsyncResult.success({ dismissed: 2, skipped: 1 });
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

  it("dismisses the questions waiting on you once asked, and says what stayed", async () => {
    fixture.dismissCalls.length = 0;
    fixture.dismissFails = false;
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    const dialog = page.getByRole("alertdialog", { name: "Dismiss 3 questions?" });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText(/Agents will see you dismissed them\./)).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(fixture.dismissCalls).toEqual([]);

    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    await userEvent.click(page.getByRole("button", { name: "Dismiss", exact: true }));
    await expect
      .element(
        page.getByText(
          "Dismissed 2 questions. 1 stayed because it would send money or mail; answer it on its card.",
        ),
      )
      .toBeVisible();
    expect(fixture.dismissCalls).toEqual([
      { environmentId: "env-ambermill", input: { orgId: "org-ambermill" } },
    ]);
  });

  it("keeps the question open with the reason when Dismiss all doesn't go through", async () => {
    fixture.dismissCalls.length = 0;
    fixture.dismissFails = true;
    await using _screen = await render(needsYou());
    await userEvent.click(page.getByRole("button", { name: "Dismiss all questions" }));
    await userEvent.click(page.getByRole("button", { name: "Dismiss", exact: true }));
    const dialog = page.getByRole("alertdialog", { name: "Dismiss 3 questions?" });
    await expect
      .element(
        dialog.getByText(
          "Couldn't dismiss the questions. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    await expect.element(dialog).toBeVisible();
  });
});
