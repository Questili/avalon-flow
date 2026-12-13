import {
  EnvironmentId,
  KinChatId,
  KinOrgId,
  KinRecordKey,
  type KinChatSummary,
} from "@t3tools/contracts";
import type { KinChatListRow } from "@t3tools/client-runtime/kin/kinChatListRows";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinChatListItem } from "./KinChatList";
import { clearKinDraft, kinDraftKey, restoreDraft } from "./kinDraft";

const env = EnvironmentId.make("env-1");
const chatId = KinChatId.make("chat-task-w12");
const title = "Invented: finalise the cake order form";

const row = (task: KinChatSummary["task"]): KinChatListRow =>
  ({
    chat: { chatId, orgId: KinOrgId.make("org-1"), lastMessage: null, task },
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
    working: false,
    fresh: true,
    retired: false,
    company: false,
    teamRoom: false,
    quietNew: false,
    pinnedAt: null,
  }) as never;

describe("a task chat in the chat list", () => {
  it("shows its task's state where a group shows its face, and is read as a task", async () => {
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ul>
          <KinChatListItem
            row={row({
              key: KinRecordKey.make("W-12"),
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
          <KinChatListItem
            row={{
              ...row(undefined),
              chat: { ...row(undefined).chat, chatId: KinChatId.make("g") },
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
    expect(task!.querySelector("[data-kin-avatar]")).toBeNull();
    expect(group!.querySelector("[data-kin-avatar]")).not.toBeNull();
  });
});

describe("an unsent draft in the chat list", () => {
  it("shows its first line to its author and goes when the box is emptied", async () => {
    const draftKey = kinDraftKey(env, "org-1", chatId);
    restoreDraft(draftKey, "Invented: send the proof Friday\nand the logos Monday");
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ul>
          <KinChatListItem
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
    clearKinDraft(draftKey);
    await expect.element(draftLine).not.toBeInTheDocument();
  });
});
