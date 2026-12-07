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
    /** The next reads of an ask's card fail with no answer while this is above zero. */
    askFailures: 0,
  };
});
vi.mock(import("./kinClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { fail } = await import("effect/Cause");
  const askCards = new Map<string, import("effect/reactivity").Atom.Atom<unknown>>();
  return {
    ...actual,
    kinClient: {
      ...actual.kinClient,
      // One atom per ask, as the real family keeps, so a refresh reads the same one again.
      askCard: (target: { readonly input: { readonly askId: string } }) =>
        askCards.get(target.input.askId) ??
        askCards
          .set(
            target.input.askId,
            Atom.make(() => {
              fixture.askReads.push(target.input.askId);
              if (fixture.askFailures > 0) {
                fixture.askFailures -= 1;
                return AsyncResult.failure(fail(new Error("socket closed")));
              }
              return AsyncResult.success({ kind: "line" });
            }),
          )
          .get(target.input.askId)!,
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
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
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

  it("an ask that didn't load says so in the dialog, and Try again reads it again", async () => {
    fixture.askReads.length = 0;
    fixture.askFailures = 1;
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
    await expect.element(page.getByText("This question is already settled.")).toBeVisible();
    // Focus stays on the frame that now holds the answer, inside the dialog.
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement?.textContent).toBe("This question is already settled.");
    expect(fixture.askReads.filter((id) => id === "ask-bill")).toHaveLength(2);
  });
});
