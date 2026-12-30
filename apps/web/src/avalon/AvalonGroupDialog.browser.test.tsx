import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMembersResult,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  members: null as unknown,
  refuse: null as string | null,
  added: [] as Array<unknown>,
  leads: null as unknown,
  people: null as unknown,
}));

vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("./useAvalonHost", () => ({
  useAvalonHostAt: () => ({
    _tag: "host",
    probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "rhea" }] } },
  }),
}));
vi.mock("./useAvalonWork", () => ({ useAvalonReinvited: () => ["anu"] }));
vi.mock("./avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./avalonClient")>();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const read = (value: () => unknown) => Atom.make(() => AsyncResult.success(value()));
  const leads = read(() => host.leads);
  const people = read(() => host.people);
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
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  return {
    useAtomCommand: () => async (value: { readonly input: unknown }) => {
      if (host.refuse !== null)
        return AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason: "not_allowed", message: host.refuse })),
        );
      host.added.push(value.input);
      return AsyncResult.success({ chatId: "chat-new" });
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

const person = (personId: string, displayName: string) => ({
  personId,
  displayName,
  handle: personId,
});
const team = {
  people: [person("rhea", "Rhea Kapoor"), person("priya", "Priya")],
  joined: ["rhea", "priya"],
};

async function open(
  members: AvalonChatMembersResult | null,
  refuse: string | null = null,
  directory: { readonly people: unknown; readonly leads: unknown } = {
    people: team,
    leads: { leads: [] },
  },
) {
  host.members = members;
  host.people = directory.people;
  host.leads = directory.leads;
  host.refuse = refuse;
  host.added = [];
  const screen = await render(
    <AppAtomRegistryProvider>
      <AvalonGroupDialogHost />
    </AppAtomRegistryProvider>,
    { router: "/avalon" },
  );
  await act(() =>
    appAtomRegistry.set(avalonGroupFormAtom, {
      environmentId,
      orgId,
      chatId: members === null ? null : chatId,
    }),
  );
  return screen;
}

describe("making a group", () => {
  const directory = {
    people: {
      people: [...team.people, person("anu", "Anu Bose"), person("sam", "S".repeat(80))],
      joined: [...team.joined, "sam"],
    },
    leads: {
      leads: [
        { agentId: "chief", name: "Chief of staff", domain: "chief" },
        { agentId: "finance", name: "Finance", domain: "finance" },
      ],
    },
  };

  it("picks teammates and agents from one list and names the group after them", async () => {
    await using _screen = await open(null, null, directory);
    const dialog = page.getByRole("dialog", { name: "New group" });
    const create = dialog.getByRole("button", { name: "Create" });
    const search = dialog.getByRole("searchbox", { name: "Search people and agents" });
    await expect.element(search).toHaveFocus();
    await expect.element(create).toBeDisabled();
    // Invited and not joined: shown with why, and not pickable.
    await expect
      .element(dialog.getByRole("checkbox", { name: /Anu Bose.*hasn't joined yet/ }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.click(dialog.getByRole("checkbox", { name: /Finance/ }));
    // Return takes the first match and clears the search for the next name.
    await userEvent.fill(search, "chief");
    await userEvent.keyboard("{Enter}");
    await expect.element(search).toHaveValue("");
    await userEvent.fill(search, "pri");
    await userEvent.keyboard("{Enter}");
    await userEvent.fill(search, "nobody at all");
    await expect.element(dialog.getByText("No matches found")).toBeVisible();
    // Picks stay in view through a search, and come off there.
    await userEvent.click(dialog.getByRole("button", { name: "Remove Chief of staff" }));
    await expect.element(dialog.getByPlaceholder("Finance, Priya, Rhea")).toBeVisible();
    await userEvent.click(create);
    await expect.element(dialog).not.toBeInTheDocument();
    expect(host.added).toEqual([
      { orgId, title: "Finance, Priya, Rhea", agentIds: ["finance"], personIds: ["priya"] },
    ]);
  });

  it("keeps a typed name and the picks when the host refuses", async () => {
    await using _screen = await open(null, "You and Priya can't be in a group.", directory);
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "  Launch ");
    await userEvent.click(page.getByRole("checkbox", { name: "Priya" }));
    await userEvent.click(page.getByRole("button", { name: "Create" }));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("You and Priya can't be in a group.");
    host.refuse = null;
    await userEvent.click(page.getByRole("button", { name: "Create" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.added).toEqual([{ orgId, title: "Launch", agentIds: [], personIds: ["priya"] }]);
  });

  it("offers nothing to fill in when there is no one to add", async () => {
    await using _screen = await open(null, null, {
      people: { people: [team.people[0]], joined: ["rhea"] },
      leads: { leads: [] },
    });
    await expect.element(page.getByText(/Nobody else is on the team yet/)).toBeVisible();
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
    await act(() => appAtomRegistry.set(avalonGroupFormAtom, null));
  });
});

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
    await expect.element(page.getByRole("checkbox", { name: "Priya" })).toBeVisible();
    await expect.element(page.getByText(/put on .* too/)).not.toBeInTheDocument();
    await act(() => appAtomRegistry.set(avalonGroupFormAtom, null));
  });

  it("shows the host's refusal for a private task in the form's error line", async () => {
    const refusal = "This task is private. Ask Rhea to add them.";
    await using _screen = await open(chatOf(task), refusal);
    await userEvent.click(page.getByRole("checkbox", { name: "Priya" }));
    await userEvent.click(page.getByRole("button", { name: /^Add/ }));
    await expect.element(page.getByRole("alert")).toHaveTextContent(refusal);
    await act(() => appAtomRegistry.set(avalonGroupFormAtom, null));
  });

  it("closes untouched immediately, asks before discarding unsaved picks, and saves without asking", async () => {
    await using _screen = await open(chatOf(undefined));
    await expect.element(page.getByRole("checkbox", { name: "Priya" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    await act(() => appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId }));
    await userEvent.click(page.getByRole("checkbox", { name: "Priya" }));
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
    await userEvent.click(page.getByRole("checkbox", { name: "Priya" }));
    await userEvent.click(page.getByRole("button", { name: /^Add/ }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
  });
});
