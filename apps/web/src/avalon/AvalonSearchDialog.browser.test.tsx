import {
  EnvironmentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonSearchResult,
} from "@t3tools/contracts";
import type {
  AvalonSearchHitView,
  AvalonSearchState,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  search: null as unknown,
  typed: [] as Array<string>,
  ownerLevel: true,
  reach: null as { readonly money: boolean; readonly clients: boolean } | null,
  /** The real search, with only the host's answer made up here. */
  live: null as AvalonSearchResult | null,
  asked: [] as Array<string>,
}));

vi.mock(import("./useAvalonDocs"), async (importOriginal) => {
  const { makeAvalonDocsHooks } =
    await import("@t3tools/client-runtime/avalon/react/avalonDocsHooks");
  const Effect = await import("effect/Effect");
  // The real search hook, on a host whose search answers with `state.live`.
  const live = makeAvalonDocsHooks(
    {
      avalonClient: {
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
    useAvalonSearch: ((...args: Parameters<typeof live.useAvalonSearch>) =>
      state.live !== null
        ? live.useAvalonSearch(...args)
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
vi.mock(import("./useAvalonShell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonShell: (() => null) as never,
}));
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => {
  const { AVALON_SCOPE_ALL } = await import("@t3tools/client-runtime/avalon/avalonViewerScope");
  return {
    ...(await importOriginal()),
    useAvalonViewerScope: (() => AVALON_SCOPE_ALL) as never,
    useAvalonOwnerLevel: (() => state.ownerLevel) as never,
    useAvalonPlaceReach: (() => state.reach) as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonSearchDialog } from "./AvalonSearchDialog";

const at = "2026-11-18T10:00:00.000Z";

function setup(
  search: Partial<AvalonSearchState>,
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
  } satisfies AvalonSearchState;
}

const dialog = (
  onOpen: (hit: AvalonSearchHitView) => void = () => {},
  initialText?: string,
  onClose: () => void = () => {},
) => (
  <AppAtomRegistryProvider>
    <AvalonSearchDialog
      environmentId={EnvironmentId.make("env-1")}
      orgId={AvalonOrgId.make("org-1")}
      onOpen={onOpen}
      onClose={onClose}
      {...(initialText === undefined ? {} : { initialText })}
    />
  </AppAtomRegistryProvider>
);

describe("AvalonSearchDialog", () => {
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
          recordId: AvalonRecordId.make("r-W-7"),
          key: AvalonRecordKey.make("W-7"),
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
      recordId: AvalonRecordId.make(`r-${key}`),
      key: AvalonRecordKey.make(key),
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
      chatId: AvalonChatId.make("chat-cos"),
      messageId: AvalonMessageId.make(id),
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
          recordId: AvalonRecordId.make("r-W-5"),
          key: AvalonRecordKey.make("W-5"),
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
      .toBe("/avalon/env-1/org-1/chat-cos?message=m-1");
  });

  it("opens the first message on Enter when no record matched", async () => {
    setup({
      text: "march",
      answered: "march",
      hits: [],
      messages: [
        {
          chatId: AvalonChatId.make("chat-cos"),
          messageId: AvalonMessageId.make("m-1"),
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
      .toBe("/avalon/env-1/org-1/chat-cos?message=m-1");
  });

  it("opens nothing on Enter while the results still answer the words before", async () => {
    setup({
      text: "booking app",
      answered: "sms",
      hits: [
        {
          recordId: AvalonRecordId.make("r-W-5"),
          key: AvalonRecordKey.make("W-5"),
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
