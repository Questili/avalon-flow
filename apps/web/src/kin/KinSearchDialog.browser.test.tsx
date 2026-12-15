import {
  EnvironmentId,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinRecordId,
  KinRecordKey,
  type KinSearchResult,
} from "@t3tools/contracts";
import type { KinSearchHitView, KinSearchState } from "@t3tools/client-runtime/kin/kinDocs";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  search: null as unknown,
  typed: [] as Array<string>,
  ownerLevel: true,
  reach: null as { readonly money: boolean; readonly clients: boolean } | null,
  /** The real search, with only the host's answer made up here. */
  live: null as KinSearchResult | null,
  asked: [] as Array<string>,
}));

vi.mock(import("./useKinDocs"), async (importOriginal) => {
  const { makeKinDocsHooks } = await import("@t3tools/client-runtime/kin/react/kinDocsHooks");
  const Effect = await import("effect/Effect");
  // The real search hook, on a host whose search answers with `state.live`.
  const live = makeKinDocsHooks(
    {
      kinClient: {
        search: {
          label: "search",
          run: (_registry: unknown, { input }: { readonly input: { readonly text: string } }) =>
            Effect.sync(() => {
              state.asked.push(input.text);
              return state.live;
            }),
        },
      },
    } as never,
    {} as never,
  );
  return {
    ...(await importOriginal()),
    useKinSearch: ((...args: Parameters<typeof live.useKinSearch>) =>
      state.live !== null
        ? live.useKinSearch(...args)
        : {
            state: state.search,
            search: {
              setText: (text: string) => state.typed.push(text),
              setClosed: () => {},
              retry: () => {},
            },
          }) as never,
  };
});
vi.mock(import("./useKinShell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinShell: (() => null) as never,
}));
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => {
  const { KIN_SCOPE_ALL } = await import("@t3tools/client-runtime/kin/kinViewerScope");
  return {
    ...(await importOriginal()),
    useKinViewerScope: (() => KIN_SCOPE_ALL) as never,
    useKinOwnerLevel: (() => state.ownerLevel) as never,
    useKinPlaceReach: (() => state.reach) as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinSearchDialog } from "./KinSearchDialog";

const at = "2026-11-18T10:00:00.000Z";

function setup(
  search: Partial<KinSearchState>,
  viewer: { readonly ownerLevel: boolean; readonly money?: boolean } = { ownerLevel: true },
) {
  state.ownerLevel = viewer.ownerLevel;
  state.reach = viewer.ownerLevel ? null : { money: viewer.money ?? false, clients: true };
  state.search = {
    text: "",
    closed: false,
    hits: null,
    messages: [],
    answered: "",
    loading: false,
    failed: null,
    ...search,
  } satisfies KinSearchState;
}

const dialog = (
  onOpen: (hit: KinSearchHitView) => void = () => {},
  initialText?: string,
  onClose: () => void = () => {},
) => (
  <AppAtomRegistryProvider>
    <KinSearchDialog
      environmentId={EnvironmentId.make("env-1")}
      orgId={KinOrgId.make("org-1")}
      onOpen={onOpen}
      onClose={onClose}
      {...(initialText === undefined ? {} : { initialText })}
    />
  </AppAtomRegistryProvider>
);

describe("KinSearchDialog", () => {
  it("opens with Tasks' words when Search all Spaces opened it, and with none otherwise", async () => {
    setup({});
    state.typed = [];
    {
      await using _screen = await render(dialog(undefined, "  summer "));
      expect(state.typed).toContain("summer");
    }
    state.typed = [];
    await using _screen = await render(dialog());
    expect(state.typed).toEqual([]);
  });

  it("finds Tasks' words at once, even when React mounts the box twice", async () => {
    state.live = {
      hits: [
        {
          recordId: KinRecordId.make("r-W-7"),
          key: KinRecordKey.make("W-7"),
          kind: "work",
          title: "Summer catalogue",
          snippet: "Summer catalogue",
          sensitive: false,
          closed: false,
          updatedAt: at,
        },
      ],
      messages: [],
      indexed: true,
      asOf: at,
    };
    try {
      // Opened after the page, as Search all Spaces opens it: React mounts it, drops it, mounts it again.
      await using screen = await render(<StrictMode />);
      await screen.rerender(<StrictMode>{dialog(undefined, "summer")}</StrictMode>);
      await expect.element(page.getByText("Summer catalogue")).toBeVisible();
      await expect.element(page.getByRole("status", { name: "Searching" })).not.toBeInTheDocument();
      expect(state.asked).toEqual(["summer"]);

      // Opened with no words, it asks the host nothing.
      state.asked = [];
      await screen.rerender(<StrictMode />);
      await screen.rerender(<StrictMode>{dialog()}</StrictMode>);
      await expect.element(page.getByRole("searchbox")).toHaveValue("");
      expect(state.asked).toEqual([]);
    } finally {
      state.asked = [];
      state.live = null;
    }
  });

  it("never names money to a teammate the host finds none for", async () => {
    setup({}, { ownerLevel: false, money: false });
    await using screen = await render(dialog());
    await expect
      .element(screen.getByRole("searchbox"))
      .toHaveAttribute("placeholder", "Search tasks, clients and docs");
    expect(screen.container.textContent).not.toMatch(/money/i);
  });

  it("opens the first result on Enter, and the one the arrows reach on Enter there", async () => {
    const hit = (key: string, title: string) => ({
      recordId: KinRecordId.make(`r-${key}`),
      key: KinRecordKey.make(key),
      kind: "work" as const,
      title,
      snippet: title,
      sensitive: false,
      closed: false,
      updatedAt: at,
    });
    setup({
      text: "sms",
      answered: "sms",
      hits: [hit("W-5", "SMS reminder integration"), hit("W-6", "SMS opt-out")],
    });
    const onOpen = vi.fn();
    await using screen = await render(dialog(onOpen));
    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowDown}{Enter}");
    expect(onOpen.mock.calls.map(([opened]) => opened.identifier)).toEqual(["W-5", "W-6", "W-5"]);

    // A letter typed on a result goes into the box instead of being lost, and Space opens nothing.
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("x ");
    await expect.element(screen.getByRole("searchbox")).toHaveFocus();
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("lists the messages found under Messages, and opens a chat at its message", async () => {
    const said = (id: string, excerpt: string) => ({
      chatId: KinChatId.make("chat-cos"),
      messageId: KinMessageId.make(id),
      chat: "Chief of staff",
      author: "Zoya",
      at,
      excerpt,
    });
    setup({
      text: "budget",
      answered: "budget",
      hits: [
        {
          recordId: KinRecordId.make("r-W-5"),
          key: KinRecordKey.make("W-5"),
          kind: "work",
          title: "Budget review",
          snippet: "Budget review",
          sensitive: false,
          closed: false,
          updatedAt: at,
        },
      ],
      messages: [said("m-1", "…the **budget** for March is ready"), said("m-2", "Budget sent")],
    });
    const onClose = vi.fn();
    await using screen = await render(dialog(undefined, undefined, onClose));
    const group = screen.getByRole("list", { name: "Messages" });
    await expect.element(group).toBeVisible();
    const shown = group.element().textContent;
    expect(shown).toContain("the budget for March is ready");
    expect(shown).toContain("Zoya · Chief of staff · ");
    expect(shown).not.toContain("**");

    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onClose).toHaveBeenCalledTimes(1);
    await expect
      .poll(() => screen.router?.state.location.href)
      .toBe("/kin/env-1/org-1/chat-cos?message=m-1");
  });

  it("opens the first message on Enter when no record matched", async () => {
    setup({
      text: "march",
      answered: "march",
      hits: [],
      messages: [
        {
          chatId: KinChatId.make("chat-cos"),
          messageId: KinMessageId.make("m-1"),
          chat: "Chief of staff",
          author: "Zoya",
          at,
          excerpt: "Budget for March",
        },
      ],
    });
    const onOpen = vi.fn();
    await using screen = await render(dialog(onOpen));
    await expect.element(screen.getByText("Nothing found")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{Enter}");
    expect(onOpen).not.toHaveBeenCalled();
    await expect
      .poll(() => screen.router?.state.location.href)
      .toBe("/kin/env-1/org-1/chat-cos?message=m-1");
  });

  it("opens nothing on Enter while the results still answer the words before", async () => {
    setup({
      text: "booking app",
      answered: "sms",
      hits: [
        {
          recordId: KinRecordId.make("r-W-5"),
          key: KinRecordKey.make("W-5"),
          kind: "work",
          title: "SMS reminder integration",
          snippet: "SMS reminder integration",
          sensitive: false,
          closed: false,
          updatedAt: at,
        },
      ],
    });
    const onOpen = vi.fn();
    await using screen = await render(dialog(onOpen));
    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{Enter}");
    expect(onOpen).not.toHaveBeenCalled();
  });
});
