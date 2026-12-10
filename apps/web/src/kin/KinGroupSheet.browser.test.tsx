import {
  EnvironmentId,
  KIN_PEOPLE_CHAT_TEAM_PREFIX,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinOrgId,
  KinPersonId,
  type KinChatMembersResult,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinGroupSheet } from "./KinGroupSheet";

const state = vi.hoisted(() => ({
  /** Whether the viewer is the owner or a co-owner. */
  ownerLevel: true,
  /** How the host answers a rename. */
  rename: "saved" as "saved" | "refused",
  renamed: [] as Array<string>,
  /** Who the host was asked to make the answerer; null for nobody. */
  leads: [] as Array<string | null>,
}));

vi.mock("./useKinOwnerLevel", () => ({ useKinOwnerLevel: () => state.ownerLevel }));
vi.mock("./KinAvatar", () => ({
  KinAvatar: (props: { readonly avatar: { readonly kind: string } }) => (
    <span data-kin-avatar={props.avatar.kind} />
  ),
}));
vi.mock("./KinPinSwitch", () => ({ KinPinSwitch: () => null }));
vi.mock("./useKinClearPreview", () => ({
  useKinClearPreview: () => ({ kept: undefined, ask: () => undefined }),
  announceKinClearKept: () => undefined,
}));
vi.mock("./kinClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("./kinClient")>();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const granted = <A extends object>(command: A) => ({ ...command, permissionAtom: () => allowed });
  return {
    ...original,
    kinClient: {
      ...original.kinClient,
      groupRename: granted(original.kinClient.groupRename),
      clear: granted(original.kinClient.clear),
      mute: granted(original.kinClient.mute),
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { Cause } = await import("effect");
  const { AsyncResult } = await import("effect/reactivity");
  const { KinChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async (value: { readonly input: { readonly title?: string } }) => {
        if (command.label === "kin:group:set-lead") {
          if (state.rename === "refused")
            return AsyncResult.failure(
              Cause.fail(
                new KinChatError({
                  reason: "not_allowed",
                  message: "Only the owner or a co-owner can change who answers.",
                }),
              ),
            );
          state.leads.push((value.input as { readonly agentId?: string | null }).agentId ?? null);
          return AsyncResult.success({});
        }
        if (command.label === "kin:group:remove-member" && state.rename === "refused")
          return AsyncResult.failure(
            Cause.fail(
              new KinChatError({
                reason: "not_allowed",
                message: "They hold this task, so they stay in its chat. Hand the task over first.",
              }),
            ),
          );
        if (command.label !== "kin:group:rename") return AsyncResult.success({});
        if (state.rename === "refused")
          return AsyncResult.failure(
            Cause.fail(
              new KinChatError({
                reason: "not_allowed",
                message: "Only the owner or a co-owner can change this group.",
              }),
            ),
          );
        state.renamed.push(value.input.title ?? "");
        return AsyncResult.success({});
      },
  };
});

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");
const person = (id: string, name: string, role: "owner" | "member" = "member") => ({
  memberId: KinMemberId.make(`m-${id}`),
  principal: { _tag: "person" as const, personId: KinPersonId.make(id) },
  role,
  leftAt: null as string | null,
  displayName: name,
});
const agent = (id: string, name: string) => ({
  memberId: KinMemberId.make(`m-${id}`),
  principal: { _tag: "agent" as const, agentId: KinAgentId.make(id) },
  role: "member",
  leftAt: null,
  displayName: name,
});

const group = (
  options: {
    readonly canManage?: boolean;
    readonly teamId?: string;
    readonly coleLeft?: boolean;
    readonly onlyWhenNamed?: boolean;
    readonly canDelete?: boolean;
    readonly keptIn?: ReadonlyArray<string>;
  } = {},
) =>
  ({
    chat: {
      chatId: KinChatId.make("chat-launch"),
      orgId,
      kind: "team_group",
      teamId: options.teamId ?? null,
      title: "Launch",
      leadAgentId: options.onlyWhenNamed ? null : KinAgentId.make("tech"),
      ...(options.onlyWhenNamed ? { defaultAnswerer: false } : {}),
    },
    ...(options.canManage === undefined ? {} : { canManage: options.canManage }),
    ...(options.canDelete === undefined ? {} : { canDelete: options.canDelete }),
    ...(options.keptIn === undefined ? {} : { keptIn: options.keptIn }),
    members: [
      person("ana", "Ana Ruiz", "owner"),
      agent("tech", "Tech lead"),
      agent("growth", "Growth"),
      { ...person("cole", "Cole Park"), leftAt: options.coleLeft ? "2026-12-06T00:00:00Z" : null },
      person("tess", "Tess Lin"),
    ],
  }) as unknown as KinChatMembersResult;

const sheet = (
  of: KinChatMembersResult,
  personId: string,
  retiredAgents: ReadonlySet<string> = new Set(),
) => (
  <AppAtomRegistryProvider>
    <KinGroupSheet
      open
      onOpenChange={() => undefined}
      group={of}
      environmentId={environmentId}
      orgId={orgId}
      personId={personId}
      muted={false}
      retiredAgents={retiredAgents}
    />
  </AppAtomRegistryProvider>
);

const setup = (ownerLevel: boolean, rename: "saved" | "refused" = "saved") => {
  state.ownerLevel = ownerLevel;
  state.rename = rename;
  state.renamed = [];
  state.leads = [];
};

const controls = ["Rename group", "Clear chat", "Delete group", "Remove Tess Lin"];

describe("a group's controls", () => {
  it("shows a co-owner in the group every change the host allows, but no Remove on their own row", async () => {
    setup(true);
    await using _screen = await render(sheet(group({ canManage: true }), "cole"), {
      router: "/kin",
    });
    for (const name of controls)
      await expect.element(page.getByRole("button", { name })).toBeVisible();
    await expect.element(page.getByRole("radio", { name: "Growth" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Add agents or people" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Remove Cole Park" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Remove Ana Ruiz" }))
      .not.toBeInTheDocument();
  });

  it("offers no Rename or Delete on a task's chat, which its task names and ends; Mute stays", async () => {
    setup(true);
    const task = group({ canManage: true });
    const taskGroup = {
      ...task,
      chat: { ...task.chat, task: { key: "W-1", title: "Launch", state: "doing" } },
    } as unknown as KinChatMembersResult;
    await using _screen = await render(sheet(taskGroup, "ana"), { router: "/kin" });
    await expect.element(page.getByRole("button", { name: "Clear chat" })).toBeVisible();
    await expect.element(page.getByRole("switch", { name: "Mute notifications" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Rename group" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Delete group" }))
      .not.toBeInTheDocument();
    // Its face is its task's state, as in the chat list and the chat's header, not a group's blob.
    expect(document.querySelector('[data-kin-avatar="group"]')).toBeNull();
  });

  it("shows the owner the same, and a teammate none", async () => {
    setup(true);
    await using screen = await render(sheet(group({ canManage: true }), "ana"), {
      router: "/kin",
    });
    await expect.element(page.getByRole("button", { name: "Rename group" })).toBeVisible();
    setup(false);
    await screen.rerender(sheet(group({ canManage: false }), "tess"));
    for (const name of controls)
      await expect.element(page.getByRole("button", { name })).not.toBeInTheDocument();
    await expect.element(page.getByRole("radio", { name: "Growth" })).not.toBeInTheDocument();
    await expect.element(page.getByText("Tess Lin")).toBeVisible();
  });

  it("follows the host: none where it refuses, the maker only on a host that doesn't say", async () => {
    setup(true);
    await using screen = await render(sheet(group({ canManage: false }), "cole"), {
      router: "/kin",
    });
    await expect.element(page.getByText("Cole Park")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Rename group" }))
      .not.toBeInTheDocument();
    await screen.rerender(sheet(group(), "cole"));
    await expect
      .element(page.getByRole("button", { name: "Rename group" }))
      .not.toBeInTheDocument();
    await screen.rerender(sheet(group(), "ana"));
    await expect.element(page.getByRole("button", { name: "Rename group" })).toBeVisible();
    await screen.rerender(
      sheet(group({ canManage: true, teamId: `${KIN_PEOPLE_CHAT_TEAM_PREFIX}x` }), "ana"),
    );
    await expect
      .element(page.getByRole("button", { name: "Rename group" }))
      .not.toBeInTheDocument();
  });

  it("offers no Delete where the host says it would refuse", async () => {
    setup(true);
    state.ownerLevel = false;
    await using _screen = await render(
      sheet(group({ canManage: true, canDelete: false }), "cole"),
      { router: "/kin" },
    );
    await expect.element(page.getByRole("button", { name: "Rename group" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Delete group" }))
      .not.toBeInTheDocument();
  });

  it("offers no Remove for a member the host keeps in", async () => {
    setup(true);
    state.ownerLevel = false;
    await using _screen = await render(
      sheet(group({ canManage: true, keptIn: ["m-tess"] }), "cole"),
      { router: "/kin" },
    );
    await expect.element(page.getByRole("button", { name: "Remove Growth" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Remove Tess Lin" }))
      .not.toBeInTheDocument();
  });

  it("takes the controls away as soon as the viewer leaves the group or the host stops saying they run it", async () => {
    setup(true);
    await using screen = await render(sheet(group({ canManage: true }), "cole"), {
      router: "/kin",
    });
    await expect.element(page.getByRole("button", { name: "Rename group" })).toBeVisible();
    await screen.rerender(sheet(group({ canManage: true, coleLeft: true }), "cole"));
    await expect
      .element(page.getByRole("button", { name: "Rename group" }))
      .not.toBeInTheDocument();
    await screen.rerender(sheet(group({ canManage: true }), "cole"));
    await expect.element(page.getByRole("button", { name: "Rename group" })).toBeVisible();
    // Below the owner level the host's word decides: a teammate it says runs the group, yes.
    state.ownerLevel = false;
    await screen.rerender(sheet(group({ canManage: true }), "cole"));
    await expect.element(page.getByRole("button", { name: "Rename group" })).toBeVisible();
    await screen.rerender(sheet(group({ canManage: false }), "cole"));
    await expect
      .element(page.getByRole("button", { name: "Rename group" }))
      .not.toBeInTheDocument();
  });

  it("offers no Remove on whoever holds a task chat's task, and says why", async () => {
    setup(true);
    const task = group({ canManage: true });
    const taskGroup = {
      ...task,
      chat: {
        ...task.chat,
        task: {
          key: "W-1",
          title: "Launch",
          state: "doing",
          holder: { _tag: "person", personId: KinPersonId.make("tess") },
        },
      },
    } as unknown as KinChatMembersResult;
    await using _screen = await render(sheet(taskGroup, "ana"), { router: "/kin" });
    await expect.element(page.getByRole("button", { name: "Remove Cole Park" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Remove Tess Lin" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText("Holds this task, so stays in this chat. Hand the task over first."))
      .toBeVisible();
  });

  it("shows the host's sentence when it keeps someone in a task's chat anyway", async () => {
    setup(true, "refused");
    const task = group({ canManage: true });
    const taskGroup = {
      ...task,
      chat: { ...task.chat, task: { key: "W-1", title: "Launch", state: "doing" } },
    } as unknown as KinChatMembersResult;
    await using _screen = await render(sheet(taskGroup, "ana"), { router: "/kin" });
    await page.getByRole("button", { name: "Remove Tess Lin" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect
      .element(
        page.getByText("They hold this task, so they stay in its chat. Hand the task over first."),
      )
      .toBeVisible();
  });

  it("says the host's own words when it refuses a change", async () => {
    setup(true, "refused");
    await using _screen = await render(sheet(group({ canManage: true }), "cole"), {
      router: "/kin",
    });
    await page.getByRole("button", { name: "Rename group" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("Dispatch");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect
      .element(page.getByText("Only the owner or a co-owner can change this group."))
      .toBeVisible();
    expect(state.renamed).toEqual([]);
  });
});

describe("who answers when nobody is named", () => {
  it("offers an agent or Only when named, and says what happens to an unnamed message", async () => {
    setup(true);
    await using screen = await render(sheet(group({ canManage: true }), "ana"), {
      router: "/kin",
    });
    await expect.element(page.getByRole("radio", { name: "Tech lead" })).toBeChecked();
    await expect
      .element(page.getByText("Tech lead answers a message that names no agent.", { exact: false }))
      .toBeVisible();
    await page.getByRole("radio", { name: "Only when named" }).click();
    expect(state.leads).toEqual([null]);
    // The host's answer: nobody answers by default; the way back is the agent's own choice.
    await screen.rerender(sheet(group({ canManage: true, onlyWhenNamed: true }), "ana"));
    await expect.element(page.getByRole("radio", { name: "Only when named" })).toBeChecked();
    await expect
      .element(page.getByText("A message that names no agent gets no answer.", { exact: false }))
      .toBeVisible();
    await page.getByRole("radio", { name: "Growth" }).click();
    expect(state.leads).toEqual([null, "growth"]);
  });

  it("says a refused change right under the choice, where the person is looking", async () => {
    setup(true, "refused");
    await using _screen = await render(sheet(group({ canManage: true }), "ana"), {
      router: "/kin",
    });
    const choice = page.getByRole("radio", { name: "Only when named" });
    await choice.click();
    const refusal = page.getByText("Only the owner or a co-owner can change who answers.");
    await expect.element(refusal).toBeVisible();
    const after = choice.element().compareDocumentPosition(refusal.element());
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says nothing about answering when the group's only agents are retired", async () => {
    setup(false);
    await using _screen = await render(
      sheet(group({ canManage: false, onlyWhenNamed: true }), "tess", new Set(["tech", "growth"])),
      { router: "/kin" },
    );
    await expect.element(page.getByText("Tess Lin")).toBeVisible();
    await expect
      .element(page.getByText("Agents here answer only when a message names them with @."))
      .not.toBeInTheDocument();
  });

  it("tells a teammate who can't change it that agents answer only when named", async () => {
    setup(false);
    await using _screen = await render(
      sheet(group({ canManage: false, onlyWhenNamed: true }), "tess"),
      { router: "/kin" },
    );
    await expect
      .element(page.getByText("Agents here answer only when a message names them with @."))
      .toBeVisible();
    await expect
      .element(page.getByRole("radio", { name: "Only when named" }))
      .not.toBeInTheDocument();
  });
});
