import { AvalonChatId, AvalonOrgId, type AvalonChatSummary } from "@t3tools/contracts/avalonChat";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AvalonChatListRow } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonChatListItem } from "./AvalonChatList";
import { clearAvalonDraft, avalonDraftKey, restoreDraft } from "./avalonDraft";

const env = EnvironmentId.make("env-1");
const chatId = AvalonChatId.make("chat-task-w12");
const title = "Invented: finalise the cake order form";

const row = (task: AvalonChatSummary["task"]): AvalonChatListRow =>
  ({
    chat: { chatId, orgId: AvalonOrgId.make("org-1"), lastMessage: null, task },
    view: {
      chatId,
      title,
      avatar: { kind: "group", seed: "group:chat-task-w12" },
      author: null,
      preview: "",
      sentAt: null,
      unread: 0,
      muted: false,
    },
    author: null,
    preview: "",
    needsYou: false,
    mark: 0,
    working: false,
    fresh: true,
    retired: false,
    company: false,
    pinnedAt: null,
  }) as never;

describe("a task chat in the chat list", () => {
  it("shows its task's state where a group shows its face, and is read as a task", async () => {
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ul>
          <AvalonChatListItem
            row={row({
              key: AvalonRecordKey.make("W-12"),
              title,
              state: "doing",
              dueAt: null,
              dueAllDay: false,
              late: false,
              closedAt: null,
            } as never)}
            environmentId={env}
            active={false}
            onOpen={() => {}}
          />
          <AvalonChatListItem
            row={{
              ...row(undefined),
              chat: { ...row(undefined).chat, chatId: AvalonChatId.make("g") },
            }}
            environmentId={env}
            active={false}
            onOpen={() => {}}
          />
        </ul>
      </AppAtomRegistryProvider>,
    );
    const links = page.getByRole("link");
    await expect.element(links.first()).toBeVisible();
    const [task, group] = links.elements();
    expect(task!.getAttribute("aria-label")).toMatch(/^Task: /);
    expect(group!.getAttribute("aria-label")).not.toMatch(/^Task: /);
    expect(task!.querySelector("[data-avalon-avatar]")).toBeNull();
    expect(group!.querySelector("[data-avalon-avatar]")).not.toBeNull();
  });
});

describe("an unsent draft in the chat list", () => {
  it("shows its first line to its author and goes when the box is emptied", async () => {
    const draftKey = avalonDraftKey(env, "org-1", chatId);
    restoreDraft(draftKey, "Invented: send the proof Friday\nand the logos Monday");
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ul>
          <AvalonChatListItem
            row={row(undefined)}
            environmentId={env}
            active={false}
            onOpen={() => {}}
          />
        </ul>
      </AppAtomRegistryProvider>,
    );
    const draftLine = page.getByText("Draft:", { exact: false });
    await expect.element(draftLine).toBeVisible();
    const link = page.getByRole("link").element();
    expect(link.textContent).toContain("Draft: Invented: send the proof Friday");
    expect(link.textContent).not.toContain("logos");
    expect(link.getAttribute("aria-label")).toContain("Draft: Invented: send the proof Friday");
    clearAvalonDraft(draftKey);
    await expect.element(draftLine).not.toBeInTheDocument();
  });
});

describe("a stalled row in the chat list", () => {
  it("shows why on one line instead of Working plus a bare Stalled badge, and keeps the screen-reader label", async () => {
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ul>
          <AvalonChatListItem
            row={{ ...row(undefined), working: true }}
            environmentId={env}
            active={false}
            status="stalled"
            stalledReason="No progress for 35m"
            onOpen={() => {}}
          />
          <AvalonChatListItem
            row={{
              ...row(undefined),
              chat: { ...row(undefined).chat, chatId: AvalonChatId.make("z") },
              working: false,
            }}
            environmentId={env}
            active={false}
            status="stalled"
            stalledReason="Zoya hasn't answered for 2d"
            onOpen={() => {}}
          />
        </ul>
      </AppAtomRegistryProvider>,
    );
    const links = page.getByRole("link");
    await expect.element(links.first()).toBeVisible();
    const [runRow, askRow] = links.elements();
    expect(runRow!.textContent).toContain("No progress for 35m");
    expect(runRow!.textContent).not.toContain("Working");
    expect(runRow!.textContent).not.toContain("Stalled");
    expect(runRow!.getAttribute("aria-label")).toContain("Stalled: No progress for 35m.");
    expect(askRow!.textContent).toContain("Zoya hasn't answered for 2d");
    expect(askRow!.textContent).not.toContain("Stalled");
    expect(askRow!.getAttribute("aria-label")).toContain("Stalled: Zoya hasn't answered for 2d.");
  });
});
