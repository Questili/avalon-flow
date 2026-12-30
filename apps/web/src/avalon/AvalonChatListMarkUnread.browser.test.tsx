import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AvalonChatListRow } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonChatListItem } from "./AvalonChatList";

const state = vi.hoisted(() => ({
  /** What the right-click menu offered, by id. */
  offered: [] as Array<string>,
  /** Which item the person picks. */
  pick: "unread" as string | null,
  sent: [] as Array<{ readonly label: string; readonly input: unknown }>,
}));

vi.mock("../localApi", () => ({
  readLocalApi: () => ({
    contextMenu: {
      show: async (items: ReadonlyArray<{ readonly id: string }>) => {
        state.offered = items.map((item) => item.id);
        return state.pick;
      },
    },
  }),
}));
vi.mock("./avalonClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("./avalonClient")>();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const granted = <A extends object>(command: A) => ({ ...command, permissionAtom: () => allowed });
  return {
    ...original,
    avalonClient: {
      ...original.avalonClient,
      pin: granted(original.avalonClient.pin),
      markUnread: granted(original.avalonClient.markUnread),
    },
  };
});
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand:
    (command: { readonly label: string }) => async (value: { readonly input: unknown }) => {
      state.sent.push({ label: command.label, input: value.input });
      return AsyncResult.success({});
    },
}));

const env = EnvironmentId.make("env-1");
const chatId = AvalonChatId.make("chat-read");

const row = (unread: number): AvalonChatListRow =>
  ({
    chat: { chatId, orgId: AvalonOrgId.make("org-1"), lastMessage: null },
    view: {
      chatId,
      title: "Invented: bakery launch",
      avatar: { kind: "group", seed: "group:chat-read" },
      author: null,
      preview: "Invented line",
      sentAt: null,
      unread,
      muted: false,
    },
    author: null,
    preview: "Invented line",
    needsYou: false,
    mark: unread,
    working: false,
    fresh: false,
    retired: false,
    company: false,
    pinnedAt: null,
  }) as never;

const item = (unread: number, active = false) => (
  <AppAtomRegistryProvider>
    <ul>
      <AvalonChatListItem
        row={row(unread)}
        environmentId={env}
        active={active}
        pinnable
        onOpen={() => {}}
      />
    </ul>
  </AppAtomRegistryProvider>
);

const setup = (pick: string | null) => {
  state.offered = [];
  state.pick = pick;
  state.sent = [];
};

describe("marking a chat unread from the chat list", () => {
  it("offers Mark unread beside Pin on a read chat and asks the host for it", async () => {
    setup("unread");
    await using _screen = await render(item(0));
    await userEvent.click(page.getByRole("link"), { button: "right" });
    await vi.waitFor(() =>
      expect(state.sent).toEqual([{ label: "avalon:mark-unread", input: { chatId } }]),
    );
    expect(state.offered).toEqual(["pin", "unread"]);
  });

  it("offers only Pin on a chat already unread, or on the chat that is open", async () => {
    setup(null);
    for (const [unread, active] of [
      [2, false],
      [0, true],
    ] as const) {
      await using _screen = await render(item(unread, active));
      await userEvent.click(page.getByRole("link"), { button: "right" });
      await vi.waitFor(() => expect(state.offered).toEqual(["pin"]));
      state.offered = [];
    }
    expect(state.sent).toEqual([]);
  });
});
