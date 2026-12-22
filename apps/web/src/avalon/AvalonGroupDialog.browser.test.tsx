import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  EnvironmentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMembersResult,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  members: null as unknown,
  refuse: null as string | null,
  added: [] as Array<unknown>,
}));

vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("./useAvalonHost", () => ({ useAvalonHostAt: () => ({ _tag: "none" }) }));
vi.mock("./useAvalonWork", () => ({ useAvalonReinvited: () => [] }));
vi.mock("./avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./avalonClient")>();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const ok = (value: unknown) => Atom.make(() => AsyncResult.success(value));
  const leads = ok({ leads: [] });
  const people = ok({
    people: [{ personId: "priya", displayName: "Priya" }],
    joined: ["priya"],
  });
  const members = Atom.make(() => AsyncResult.success(host.members));
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      leads: () => leads,
      people: () => people,
      chatMembers: () => members,
    } as never,
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { Cause } = await import("effect");
  const { AsyncResult } = await import("effect/reactivity");
  const { AvalonChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand: () => async (value: { readonly input: unknown }) => {
      if (host.refuse !== null)
        return AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason: "not_allowed", message: host.refuse })),
        );
      host.added.push(value.input);
      return AsyncResult.success({});
    },
  };
});

import "~/index.css";
import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonGroupDialogHost } from "./AvalonGroupDialog";
import { avalonGroupFormAtom } from "./avalonGroupForm";

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");
const chatId = AvalonChatId.make("task-chat-w12");
const chatOf = (task: unknown) =>
  ({
    chat: {
      chatId,
      orgId,
      kind: "team_group",
      teamId: null,
      title: "Invented: finalise the cake order form",
      leadAgentId: null,
      ...(task === undefined ? {} : { task }),
    },
    members: [
      {
        memberId: AvalonMemberId.make("m-rhea"),
        principal: { _tag: "person", personId: AvalonPersonId.make("rhea") },
        role: "owner",
        leftAt: null,
        displayName: "Rhea",
      },
    ],
  }) as unknown as AvalonChatMembersResult;
const task = { key: "W-12", title: "Invented: finalise the cake order form", state: "doing" };

async function open(members: AvalonChatMembersResult, refuse: string | null = null) {
  host.members = members;
  host.refuse = refuse;
  host.added = [];
  const screen = await render(
    <AppAtomRegistryProvider>
      <AvalonGroupDialogHost />
    </AppAtomRegistryProvider>,
  );
  await act(() => appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId }));
  return screen;
}

describe("adding people to a task's chat", () => {
  it("says, before anyone is picked, that they are put on the task too", async () => {
    await using _screen = await open(chatOf(task));
    await expect
      .element(
        page.getByText("Anyone you add is put on Invented: finalise the cake order form too."),
      )
      .toBeVisible();
    await act(() => appAtomRegistry.set(avalonGroupFormAtom, null));
  });

  it("says nothing of a task in a group that has none", async () => {
    await using _screen = await open(chatOf(undefined));
    await expect.element(page.getByText("Priya")).toBeVisible();
    await expect.element(page.getByText(/put on .* too/)).not.toBeInTheDocument();
    await act(() => appAtomRegistry.set(avalonGroupFormAtom, null));
  });

  it("shows the host's refusal for a private task in the form's error line", async () => {
    const refusal = "This task is private. Ask Rhea to add them.";
    await using _screen = await open(chatOf(task), refusal);
    await userEvent.click(page.getByText("Priya"));
    await userEvent.click(page.getByRole("button", { name: /^Add/ }));
    await expect.element(page.getByRole("alert")).toHaveTextContent(refusal);
    await act(() => appAtomRegistry.set(avalonGroupFormAtom, null));
  });

  it("closes untouched immediately, asks before discarding unsaved picks, and saves without asking", async () => {
    await using _screen = await open(chatOf(undefined));
    await expect.element(page.getByText("Priya")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    await act(() => appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId }));
    await userEvent.click(page.getByText("Priya"));
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.keep }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
    await expect.element(page.getByRole("dialog")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.discard }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    await act(() => appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId }));
    await userEvent.click(page.getByText("Priya"));
    await userEvent.click(page.getByRole("button", { name: /^Add/ }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
  });
});
