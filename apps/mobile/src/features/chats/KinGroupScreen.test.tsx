import {
  KIN_PEOPLE_CHAT_TEAM_PREFIX,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinOrgId,
  KinPersonId,
  type KinChatMembersResult,
} from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state, box, label } = vi.hoisted(() => ({
  state: {
    group: null as unknown,
    ownerLevel: true,
    personId: "cole",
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
  return {
    useAtomRefresh: () => () => {},
    useAtomValue: (atom: { readonly read?: "members" }) =>
      atom.read === "members" ? AsyncResult.success(state.group) : true,
  };
});
vi.mock("./state/kinClient", () => ({
  kinClient: new Proxy(
    { chatMembers: () => ({ read: "members" }) },
    {
      get: (target, key) =>
        key === "chatMembers" ? target.chatMembers : { name: key, permissionAtom: () => ({}) },
    },
  ),
}));
vi.mock("./state/useKinHost", () => ({
  useKinHostAt: () => ({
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
vi.mock("./state/kinChatOnly", () => ({ useKinIsOwnerLevel: () => state.ownerLevel }));
vi.mock("./state/kinHome", () => ({ kinListRoute: () => null }));
vi.mock("./state/kinChatStack", () => ({ kinStackWithoutChat: () => null }));
vi.mock("../../lib/root-stack-reset", () => ({ resetRootStack: () => {} }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { refresh: () => {} } }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly name?: string }) => (input: unknown) =>
    state.commands[command.name ?? ""]?.(input) ?? Promise.resolve(null),
}));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: box }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ accessibilityLabel, label: text, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(accessibilityLabel ?? text)}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <div>{String(message)}</div>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: label }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: label }));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label: text, accessory }: Props) => (
    <div>
      {String(text)}
      {accessory as ReactNode}
    </div>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: box }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: box }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: box }));
vi.mock("../settings/components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("./components/KinAvatar", () => ({ KinAvatar: () => null }));
vi.mock("./components/KinScreenState", () => ({ KinLoading: () => null }));
vi.mock("./components/KinWorkPieces", () => ({ KinWorkToggleRow: () => null }));

import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";

import { KinGroupScreen } from "./KinGroupScreen";

const person = (id: string, name: string, role: "owner" | "member" = "member") => ({
  memberId: KinMemberId.make(`m-${id}`),
  principal: { _tag: "person" as const, personId: KinPersonId.make(id) },
  role,
  leftAt: null,
  displayName: name,
});

const group = (canManage: boolean | undefined, teamId: string | null = null) =>
  ({
    chat: {
      chatId: KinChatId.make("chat-launch"),
      orgId: KinOrgId.make("org-1"),
      kind: "team_group",
      teamId,
      title: "Launch",
      leadAgentId: KinAgentId.make("tech"),
    },
    ...(canManage === undefined ? {} : { canManage }),
    members: [
      person("ana", "Ana Ruiz", "owner"),
      {
        ...person("tech", "Tech lead"),
        principal: { _tag: "agent", agentId: KinAgentId.make("tech") },
      },
      {
        ...person("growth", "Growth"),
        principal: { _tag: "agent", agentId: KinAgentId.make("growth") },
      },
      person("cole", "Cole Park"),
      person("tess", "Tess Lin"),
    ],
  }) as unknown as KinChatMembersResult;

/** The buttons the phone's group details offer this viewer. */
const offered = (of: KinChatMembersResult, personId: string, ownerLevel: boolean) => {
  state.group = of;
  state.personId = personId;
  state.ownerLevel = ownerLevel;
  const html = renderToStaticMarkup(
    <KinGroupScreen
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
  "Rename group",
  "Clear chat",
  "Delete group",
];

describe("the phone's group details", () => {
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

  it("offers none to a teammate, where the host refuses, or in a two-person chat", () => {
    expect(offered(group(false), "tess", false)).toEqual([]);
    expect(offered(group(false), "cole", true)).toEqual([]);
    expect(offered(group(true, `${KIN_PEOPLE_CHAT_TEAM_PREFIX}x`), "ana", true)).toEqual([]);
    expect(offered(group(true), "cole", false)).toEqual([]);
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
        <KinGroupScreen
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

describe("the phone's group details, clearing", () => {
  const open = async () => {
    state.group = group(true);
    state.personId = "ana";
    state.ownerLevel = true;
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <KinGroupScreen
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
      press: (text: string) => act(async () => button(text)!.click()),
      [Symbol.asyncDispose]: () => act(async () => root.unmount()),
    };
  };

  it("keeps Delete group shut while it asks what Clear would keep, then opens Clear's warning", async () => {
    let answer: (value: unknown) => void = () => {};
    state.commands = {
      clearPreview: () => new Promise((resolve) => (answer = resolve)),
    };
    await using screen = await open();
    await screen.press("Clear chat");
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
      clearPreview: async () => AsyncResult.failure(Cause.fail(new Error("refused"))),
    };
    await using screen = await open();
    await screen.press("Clear chat");
    expect(screen.host.textContent).not.toContain("Clear this chat?");
    expect(screen.button("Clear chat")?.disabled).toBe(false);
    expect(screen.host.textContent).toMatch(/clear this chat/i);
  });
});
