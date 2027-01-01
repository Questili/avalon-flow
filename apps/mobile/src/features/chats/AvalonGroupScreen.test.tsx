import {
  AVALON_PEOPLE_CHAT_TEAM_PREFIX,
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMembersResult,
  AvalonChatError,
} from "@t3tools/contracts/avalonChat";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state, box, label, atoms } = vi.hoisted(() => ({
  atoms: {
    version: 0,
    listeners: new Set<() => void>(),
    subscribe(listener: () => void) {
      atoms.listeners.add(listener);
      return () => atoms.listeners.delete(listener);
    },
    changed() {
      atoms.version += 1;
      for (const listener of atoms.listeners) listener();
    },
  },
  state: {
    group: null as unknown,
    ownerLevel: true,
    personId: "cole",
    /** Permission atoms by command name; any not listed is allowed. */
    perms: {} as Record<string, boolean>,
    commands: {} as Record<string, (input: unknown) => Promise<unknown>>,
  },
  box: ({ children }: Props) => <div>{children}</div>,
  label: ({ label: text, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {String(text)}
    </button>
  ),
}));

vi.mock("react-native", () => ({ View: ({ children }: Props) => <div>{children}</div> }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  return {
    useAtomRefresh: () => () => {},
    // Subscribed like a real atom, so `changed()` re-renders the readers it reaches.
    useAtomValue: (atom: { readonly read?: "members" | "people"; readonly perm?: string }) => {
      useSyncExternalStore(
        atoms.subscribe,
        () => atoms.version,
        () => atoms.version,
      );
      return atom.read === "members"
        ? AsyncResult.success(state.group)
        : atom.read === "people"
          ? AsyncResult.success({ people: [] })
          : atom.perm === undefined
            ? true
            : (state.perms[atom.perm] ?? true);
    },
  };
});
vi.mock("./state/avalonClient", () => ({
  avalonClient: new Proxy(
    { chatMembers: () => ({ read: "members" }), people: () => ({ read: "people" }) },
    {
      get: (target, key) =>
        key === "chatMembers" || key === "people"
          ? target[key]
          : { name: key, permissionAtom: () => ({ perm: key }) },
    },
  ),
}));
vi.mock("./state/useAvalonHost", () => ({
  useAvalonHostAt: () => ({
    _tag: "host",
    probe: {
      _tag: "ready",
      orgs: {
        orgs: [{ orgId: "org-1", agents: [] }],
        me: [{ orgId: "org-1", personId: state.personId }],
      },
    },
  }),
}));
vi.mock("./components/AvalonWorkStateSymbol", () => ({
  AVALON_TASK_MARK_SIZE: { large: 48 },
  AvalonTaskChatMark: () => null,
}));
vi.mock("./state/avalonChatOnly", () => ({ useAvalonIsOwnerLevel: () => state.ownerLevel }));
vi.mock("./avalonTaps", () => ({ sayAvalonProblem: () => {} }));
vi.mock("./state/avalonHome", () => ({ avalonListRoute: () => null }));
vi.mock("./state/avalonChatStack", () => ({ avalonStackWithoutChat: () => null }));
vi.mock("../../lib/root-stack-reset", () => ({ resetRootStack: () => {} }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { refresh: () => {} } }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly name?: string }) => (input: unknown) =>
    state.commands[command.name ?? ""]?.(input) ?? Promise.resolve(null),
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: box }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ accessibilityLabel, label: text, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {String(accessibilityLabel ?? text)}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <div>{String(message)}</div>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: label }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: label }));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label: text, description, accessory }: Props) => (
    <div>
      {String(text)}
      {description === undefined ? null : <i>{String(description)}</i>}
      {accessory as ReactNode}
    </div>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: box }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ actions }: Props) => (
    <>
      {(actions as ReadonlyArray<{ readonly title: string }>).map((action) => (
        <button key={action.title} type="button">
          {action.title}
        </button>
      ))}
    </>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: box }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: box }));
vi.mock("./components/AvalonScrollView", () => ({ AvalonScrollView: box }));
vi.mock("../settings/components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("./components/AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("./components/AvalonScreenState", () => ({ AvalonLoading: () => null }));
vi.mock("./components/AvalonWorkPieces", () => ({ AvalonWorkToggleRow: () => null }));

import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Cause from "effect/Cause";
import { avalonClearChatBody } from "@t3tools/client-runtime/avalon/avalonClearChat";
import { AVALON_GROUP_FORM } from "@t3tools/client-runtime/avalon/avalonGroups";

import { AvalonGroupScreen } from "./AvalonGroupScreen";

const person = (id: string, name: string, role: "owner" | "member" = "member") => ({
  memberId: AvalonMemberId.make(`m-${id}`),
  principal: { _tag: "person" as const, personId: AvalonPersonId.make(id) },
  role,
  leftAt: null,
  displayName: name,
});

const group = (canManage: boolean | undefined, teamId: string | null = null) =>
  ({
    chat: {
      chatId: AvalonChatId.make("chat-launch"),
      orgId: AvalonOrgId.make("org-1"),
      kind: "team_group",
      teamId,
      title: "Launch",
      leadAgentId: AvalonAgentId.make("tech"),
    },
    ...(canManage === undefined ? {} : { canManage }),
    members: [
      person("ana", "Ana Ruiz", "owner"),
      {
        ...person("tech", "Tech lead"),
        principal: { _tag: "agent", agentId: AvalonAgentId.make("tech") },
      },
      {
        ...person("growth", "Growth"),
        principal: { _tag: "agent", agentId: AvalonAgentId.make("growth") },
      },
      person("cole", "Cole Park"),
      person("tess", "Tess Lin"),
    ],
  }) as unknown as AvalonChatMembersResult;

/** The buttons the phone's group details offer this viewer. */
const offered = (of: AvalonChatMembersResult, personId: string, ownerLevel: boolean) => {
  state.group = of;
  state.personId = personId;
  state.ownerLevel = ownerLevel;
  const html = renderToStaticMarkup(
    <AvalonGroupScreen
      route={
        {
          params: { environmentId: "env-1", orgId: "org-1", chatId: "chat-launch" },
        } as never
      }
    />,
  );
  return [...html.matchAll(/<button type="button">([^<]*)<\/button>/g)].map((match) => match[1]);
};

const all = [
  "Remove Tech lead",
  "Remove Growth",
  "Remove Tess Lin",
  "Add agents or people",
  "Tech lead",
  "Growth",
  "Only when named",
  "Rename group",
  "Clear chat",
  "Delete group",
];

describe("the phone's group details", () => {
  it("lets a manager turn off the only agent's default replies", () => {
    const base = group(true);
    const single = { ...base, members: base.members.filter((m) => m.memberId !== "m-growth") };
    expect(offered(single, "ana", true)).toContain("Only when named");
    expect(offered({ ...single, canManage: false }, "tess", false)).not.toContain(
      "Only when named",
    );
  });

  it("offers no Clear or Delete the host says would refuse, and every other change", () => {
    const held = { ...group(true), canClear: false, canDelete: false } as AvalonChatMembersResult;
    expect(offered(held, "cole", false)).toEqual(
      all.filter((one) => one !== "Delete group" && one !== "Clear chat"),
    );
  });

  it("offers invoice-reader invitations instead of unrestricted group additions", () => {
    const held = { ...group(true, "invoice:inv-42"), invoiceReaders: [AvalonPersonId.make("ana")] };
    const actions = offered(held, "ana", true);
    expect(actions).toContain("Invite invoice readers");
    expect(actions).not.toContain("Add agents or people");
  });

  it("offers no Remove on a member the host keeps in", () => {
    const kept = { ...group(true), keptIn: ["m-tess"] } as unknown as AvalonChatMembersResult;
    expect(offered(kept, "cole", false)).toEqual(all.filter((one) => one !== "Remove Tess Lin"));
  });

  it("offers a co-owner in the group every change, with no Remove on their own row", () => {
    expect(offered(group(true), "cole", true)).toEqual(all);
    expect(offered(group(true), "ana", true)).toEqual([
      "Remove Tech lead",
      "Remove Growth",
      "Remove Cole Park",
      "Remove Tess Lin",
      ...all.slice(3),
    ]);
  });

  it("offers none where the host refuses or in a two-person chat; a teammate who runs it, all", () => {
    expect(offered(group(false), "tess", false)).toEqual([]);
    expect(offered(group(false), "cole", true)).toEqual([]);
    expect(offered(group(true, `${AVALON_PEOPLE_CHAT_TEAM_PREFIX}x`), "ana", true)).toEqual([]);
    expect(offered(group(true), "cole", false)).not.toEqual([]);
  });

  it("offers the maker alone on a host that doesn't say", () => {
    expect(offered(group(undefined), "cole", true)).toEqual([]);
    expect(offered(group(undefined), "ana", true)).toHaveLength(all.length + 1);
  });
});

describe("the phone's group details, deleting", () => {
  it("says what can't be undone above the Delete group button, in the page", async () => {
    state.group = group(true);
    state.personId = "ana";
    state.ownerLevel = true;
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonGroupScreen
          route={
            {
              params: { environmentId: "env-1", orgId: "org-1", chatId: "chat-launch" },
            } as never
          }
        />,
      ),
    );
    const press = (text: string) =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === text)!.click();
    await act(async () => press("Delete group"));
    const text = host.textContent ?? "";
    expect(text).toContain("Delete Launch?");
    const warning = text.indexOf("This can't be undone.");
    expect(warning).toBeGreaterThan(-1);
    const buttons = [...host.querySelectorAll("button")].map((button) => button.textContent);
    expect(buttons.slice(-2)).toEqual(["Delete group", "Cancel"]);
    expect(text.lastIndexOf("Delete group")).toBeGreaterThan(warning);
    expect(buttons).not.toContain("Rename group");
    await act(async () => press("Cancel"));
    expect(host.textContent).not.toContain("This can't be undone.");
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toContain(
      "Rename group",
    );
    await act(async () => root.unmount());
  });
});

const open = async () => {
  state.group = group(true);
  state.personId = "ana";
  state.ownerLevel = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <AvalonGroupScreen
        route={
          {
            params: { environmentId: "env-1", orgId: "org-1", chatId: "chat-launch" },
          } as never
        }
      />,
    ),
  );
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((each) => each.textContent === text);
  return {
    host,
    button,
    rerender: () =>
      act(async () =>
        root.render(
          <AvalonGroupScreen
            route={
              {
                params: { environmentId: "env-1", orgId: "org-1", chatId: "chat-launch" },
              } as never
            }
          />,
        ),
      ),
    press: (text: string) => act(async () => button(text)!.click()),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
};

describe("the phone's group details, clearing", () => {
  it("keeps Delete group shut while it asks what Clear would keep, then opens Clear's warning", async () => {
    let answer: (value: unknown) => void = () => {};
    state.commands = {
      clearPreview: () => new Promise((resolve) => (answer = resolve)),
    };
    let asked = 0;
    const { clearPreview } = state.commands;
    state.commands.clearPreview = (input) => {
      asked += 1;
      return clearPreview!(input);
    };
    await using screen = await open();
    const clear = screen.button("Clear chat")!;
    await act(async () => {
      clear.click();
      clear.click();
    });
    expect(asked).toBe(1);
    expect(screen.button("Delete group")?.disabled).toBe(true);
    expect(screen.button("Rename group")?.disabled).toBe(true);
    await act(async () => answer(AsyncResult.success({ keptFiles: 0 })));
    expect(screen.host.textContent).toContain("Clear this chat?");
    expect(screen.button("Delete group")).toBeUndefined();
    await screen.press("Cancel");
    expect(screen.host.textContent).not.toContain("Clear this chat?");
    expect(screen.button("Delete group")?.disabled).toBe(false);
  });

  it("offers no Clear warning when the host refused to say what clearing keeps", async () => {
    state.commands = {
      clearPreview: async () =>
        AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "not_allowed" })),
        ),
    };
    await using screen = await open();
    await screen.press("Clear chat");
    expect(screen.host.textContent).not.toContain("Clear this chat?");
    expect(screen.button("Clear chat")?.disabled).toBe(false);
    expect(screen.host.textContent).toContain("You can't do that here.");
  });

  it("offers no Clear warning when the preview got no answer, and Clear chat can be tried again", async () => {
    state.commands = {
      clearPreview: async () => AsyncResult.failure(Cause.fail(new Error("socket closed"))),
    };
    await using screen = await open();
    await screen.press("Clear chat");
    expect(screen.host.textContent).not.toContain("Clear this chat?");
    expect(screen.button("Clear chat")?.disabled).toBe(false);
  });

  it("says, above Clear chat, what clearing does and the files a doc keeps, then clears", async () => {
    const cleared: unknown[] = [];
    state.commands = {
      clearPreview: async () => AsyncResult.success({ keptFiles: 3 }),
      clear: async (input) => {
        cleared.push(input);
        return AsyncResult.success({ keptFiles: 3 });
      },
    };
    await using screen = await open();
    await screen.press("Clear chat");
    const text = screen.host.textContent ?? "";
    // The phone's words are the shared English web reads.
    const body = avalonClearChatBody("group", 3, "unknown");
    expect(text).toContain(body);
    const buttons = [...screen.host.querySelectorAll("button")].map((each) => each.textContent);
    expect(buttons.slice(-2)).toEqual(["Clear chat", "Cancel"]);
    expect(cleared).toEqual([]);
    await screen.press("Clear chat");
    expect(cleared).toEqual([{ environmentId: "env-1", input: { chatId: "chat-launch" } }]);
  });

  it("drops an open Clear warning when the person may no longer clear, and it doesn't come back", async () => {
    state.commands = { clearPreview: async () => AsyncResult.success({ keptFiles: 0 }) };
    await using screen = await open();
    await screen.press("Clear chat");
    expect(screen.host.textContent).toContain("Clear this chat?");
    state.perms = { clear: false };
    await act(async () => atoms.changed());
    expect(screen.host.textContent).not.toContain("Clear this chat?");
    expect(screen.button("Delete group")?.disabled).toBe(false);
    state.perms = {};
    await act(async () => atoms.changed());
    expect(screen.host.textContent).not.toContain("Clear this chat?");
    expect(screen.button("Clear chat")?.disabled).toBe(false);
  });
});

describe("the phone's group details, removing", () => {
  const removals = () => {
    const removed: Array<unknown> = [];
    let answer: () => void = () => {};
    state.perms = {};
    state.commands = {
      groupRemoveMember: (input) => {
        removed.push(input);
        return new Promise((resolve) => (answer = () => resolve(AsyncResult.success({}))));
      },
    };
    return { removed, answer: () => act(async () => answer()) };
  };

  it("asks first, naming the person and the group, and removes once however often it is pressed", async () => {
    const { removed, answer } = removals();
    await using screen = await open();
    await screen.press("Remove Tess Lin");
    expect(removed).toEqual([]);
    expect(screen.host.textContent).toContain("Remove Tess Lin from Launch?");
    expect(screen.host.textContent).toContain(AVALON_GROUP_FORM.removeDetail("Tess Lin", false));
    await screen.press("Cancel");
    expect(screen.host.textContent).not.toContain("from Launch?");
    expect(removed).toEqual([]);

    await screen.press("Remove Growth");
    expect(screen.host.textContent).toContain(AVALON_GROUP_FORM.removeDetail("Growth", true));
    // Another person's Remove asks about them instead.
    await screen.press("Remove Tess Lin");
    expect(screen.host.textContent).not.toContain("Remove Growth from Launch?");
    const confirm = screen.button("Remove Tess Lin")!;
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    expect(removed).toEqual([
      { environmentId: "env-1", input: { chatId: "chat-launch", memberId: "m-tess" } },
    ]);
    expect(screen.button("Remove Growth")?.disabled).toBe(true);
    await answer();
    expect(screen.button("Remove Growth")?.disabled).toBe(false);
  });

  it("can't confirm while another change is on its way", async () => {
    const { removed } = removals();
    let previewed: (value: unknown) => void = () => {};
    state.commands.clearPreview = () => new Promise((resolve) => (previewed = resolve));
    await using screen = await open();
    await screen.press("Remove Tess Lin");
    await screen.press("Clear chat");
    expect(screen.button("Remove Tess Lin")?.disabled).toBe(true);
    await screen.press("Remove Tess Lin");
    expect(removed).toEqual([]);
    await act(async () => previewed(AsyncResult.success({ keptFiles: 0 })));
  });

  it.each([
    {
      when: "they left",
      now: (of: AvalonChatMembersResult) => ({
        ...of,
        members: of.members.filter((member) => member.memberId !== "m-tess"),
      }),
    },
    {
      when: "the host now keeps them in",
      now: (of: AvalonChatMembersResult) => ({ ...of, keptIn: ["m-tess"] }),
    },
    {
      when: "the viewer no longer runs the group",
      now: (of: AvalonChatMembersResult) => ({ ...of, canManage: false }),
    },
  ])("drops the question once $when, and it doesn't come back", async ({ now }) => {
    const { removed } = removals();
    await using screen = await open();
    await screen.press("Remove Tess Lin");
    expect(screen.host.textContent).toContain("Remove Tess Lin from Launch?");
    state.group = now(group(true));
    await act(async () => atoms.changed());
    expect(screen.host.textContent).not.toContain("from Launch?");
    state.group = group(true);
    await act(async () => atoms.changed());
    expect(screen.host.textContent).not.toContain("from Launch?");
    expect(removed).toEqual([]);
  });
});

describe("the phone's group words", () => {
  it("delete in the shared English", async () => {
    state.group = group(true);
    state.personId = "ana";
    state.commands = {};
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <AvalonGroupScreen
          route={
            {
              params: { environmentId: "env-1", orgId: "org-1", chatId: "chat-launch" },
            } as never
          }
        />,
      ),
    );
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((each) => each.textContent === "Delete group")!
        .click(),
    );
    expect(host.textContent).toContain(AVALON_GROUP_FORM.closeDetail);
    await act(async () => root.unmount());
  });
});
