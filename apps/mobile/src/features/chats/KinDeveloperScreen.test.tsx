import { KIN_DEVELOPER_COPY } from "@t3tools/client-runtime/kin/kinBlocks";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  KIN_DEVELOPER_SECTION_COPY,
  type KinDeveloperSection,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
  ThreadId,
  type KinMessage,
  type KinPresence,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state, box, reads } = vi.hoisted(() => ({
  state: {
    on: true,
    permitted: true,
    connected: true,
    last: null as string | null,
    servers: [] as Array<{ id: string; label: string }>,
    pages: {} as Record<string, unknown>,
  },
  box: ({ children }: Props) => <div>{children}</div>,
  reads: [] as Array<readonly [string, unknown]>,
}));

vi.mock("react-native", () => ({ View: ({ children }: Props) => <div>{children}</div> }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
  useFocusEffect: () => {},
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: (atom: { readonly read?: string; readonly section?: string }) => {
      if (atom.read === "permission") return state.permitted;
      if (atom.read === "servers") return state.servers;
      if (atom.read === "inbox") return AsyncResult.initial();
      if (atom.section !== undefined) return AsyncResult.success(state.pages[atom.section]);
      return false;
    },
  };
});
vi.mock("./state/kinClient", () => {
  const family = (name: string) => (request: { readonly input: unknown }) => {
    reads.push([name, request.input]);
    return { section: name };
  };
  return {
    kinClient: {
      blocksTopRead: {
        permissionAtom: (environmentId: string) => {
          reads.push(["permission", environmentId]);
          return { read: "permission" };
        },
      },
      inbox: () => ({ read: "inbox" }),
      whyChat: family("whyChat"),
      blocksRecent: family("blocksRecent"),
      blocksTop: family("blocksTop"),
      whyTurns: family("whyTurns"),
      whyPush: family("whyPush"),
      whyTriggers: family("whyTriggers"),
      whyHeld: family("whyHeld"),
      whyHealth: family("whyHealth"),
    },
  };
});
vi.mock("./state/kinDeveloper", () => ({
  useKinDeveloperOn: () => state.on,
  useKinDeveloperLastSection: () => state.last,
  kinDeveloperServersAtom: { read: "servers" },
  saveKinDeveloperSection: () => {},
  setKinDeveloperOn: () => {},
}));
vi.mock("./state/useKinHost", () => ({
  useKinHostAt: () => ({ _tag: "host", connected: state.connected }),
}));
vi.mock("./state/useKinOpenChat", () => ({ useKinOpenChat: () => () => {} }));
vi.mock("../../lib/appState", () => ({ subscribeAppActive: () => () => {} }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { refresh: () => {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: box }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: box }));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: Props) => <p role="status">{String(message)}</p>,
}));
vi.mock("../../components/ui/RowPressable", () => ({ RowPressable: box }));
vi.mock("../../components/ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("../settings/components/SettingsRow", () => ({
  SettingsRow: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../settings/components/SettingsSection", () => ({ SettingsSection: box }));
vi.mock("../settings/components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({ label }: Props) => <span>{String(label)}</span>,
}));
vi.mock("./components/KinLoadFailed", () => ({ KinLoadFailed: () => null }));
vi.mock("./components/KinWorkPieces", () => ({
  KinWorkFrame: ({ children }: Props) => <main>{children}</main>,
  KinWorkLoading: () => null,
}));

import { useKinDeveloperSheetRow } from "./KinDeveloperHint";
import { KinDeveloperPage, KinDeveloperSettings } from "./KinDeveloperScreen";

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");
const at = DateTime.makeUnsafe("2026-12-01T09:00:00.000Z");

const why = (kind: string, code: string, extra: Record<string, unknown> = {}) => ({
  kind,
  id: `${kind}-${code}`,
  code,
  subject: null,
  platform: null,
  pushOutcome: null,
  httpStatus: null,
  at,
  until: null,
  chatId: null,
  messageId: null,
  eventId: null,
  wakeupId: null,
  agentId: null,
  agentName: "Chief",
  targetAgentId: null,
  targetAgentName: null,
  personId: null,
  personName: "Zoya",
  attempts: null,
  startedAt: null,
  endedAt: null,
  ...extra,
});
const page = (...entries: ReadonlyArray<unknown>) => ({ entries, next: null });

beforeEach(() => {
  Object.assign(state, {
    on: true,
    permitted: true,
    connected: true,
    last: null,
    servers: [],
    pages: {
      whyTurns: page(
        why("turn", "no_reply"),
        why("message", "reach_restricted"),
        why("turn", "person_turn_limit"),
      ),
      whyPush: page(why("push", "no_device", { pushOutcome: "skipped" })),
      whyTriggers: page(why("trigger", "agent_paused", { subject: "check_in" })),
      whyHeld: page(why("held_post", "away", { until: at })),
      whyHealth: {
        entries: [
          {
            kind: "agent_units",
            id: "units",
            code: "allowance",
            used: 20,
            limit: 20,
            resetsAt: null,
            at: null,
            personId: null,
            personName: null,
            providerId: null,
          },
        ],
        next: null,
      },
      blocksTop: {
        groups: [{ rule: "cap.teammate_turns", attempted: "turn", place: "teammate", count: 3 }],
      },
      whyChat: page(why("message", "reach_restricted", { chatId: "chat-1" })),
      blocksRecent: {
        blocks: [
          {
            seq: 1,
            at,
            rule: "hold.turn_hours",
            attempted: "turn",
            place: "owner",
            agent: null,
            person: null,
            wakeupId: "w-1",
          },
        ],
        next: null,
      },
    },
  });
  reads.length = 0;
});

const screen = (
  section: KinDeveloperSection | null,
  focus: Parameters<typeof KinDeveloperPage>[0]["focus"] = null,
) =>
  renderToStaticMarkup(
    <KinDeveloperPage
      environmentId={environmentId}
      orgId={orgId}
      focus={focus}
      section={section}
    />,
  ).replaceAll("&#x27;", "'");

describe("the phone's developer screen", () => {
  it("draws every section from its own read with the web's words", () => {
    const blocks = screen("blocks");
    expect(blocks).toContain("Teammate's turn limit");
    expect(blocks).toContain(KIN_DEVELOPER_SECTION_COPY.blocks.heading);
    expect(blocks).toContain("a turn in a teammate's request, 3 times");
    expect(screen("turns")).toContain(KIN_DEVELOPER_SECTION_COPY.turns.heading);
    const noTurn = screen("messages");
    expect(noTurn).toContain("Agent not reachable");
    expect(noTurn).not.toContain("No reply");
    expect(screen("notifications")).toContain("No way to send");
    expect(screen("scheduled")).toContain("Check-in");
    expect(screen("held")).toContain("Held until");
    expect(screen("allowances")).toContain("20 of 20");
    expect(reads.filter(([name]) => name === "whyTurns").map(([, input]) => input)).toEqual([
      { orgId },
      { orgId, noTurn: true },
    ]);
  });

  it("opens This reply on a reply's turn, with the blocks wherever that turn went", () => {
    const html = screen(null, {
      environmentId,
      chatId: KinChatId.make("chat-1"),
      wakeupId: KinWakeupId.make("w-1"),
      messageId: null,
    });
    expect(html).toContain(KIN_DEVELOPER_SECTION_COPY.chat.heading);
    expect(html).toContain(PANEL.turnMatch);
    expect(html).toContain("Turn w-1");
    expect(reads).toContainEqual(["blocksRecent", { orgId, days: 7, wakeupId: "w-1" }]);
  });

  it("says none in the newest N and offers Show more when a busy read holds no No turn row", () => {
    state.pages.whyTurns = {
      entries: Array.from({ length: 200 }, (_, index) => why("turn", `no_reply_${index}`)),
      next: { at: 1, id: "x" },
    };
    const html = screen("messages");
    expect(html).toContain(PANEL.noneInNewest(200));
    expect(html).toContain(PANEL.more);
  });

  it("opens on the section used last", () => {
    state.last = "held";
    expect(screen(null)).toContain(KIN_DEVELOPER_SECTION_COPY.held.heading);
  });

  it("names the server only when the phone has more than one", () => {
    expect(screen("held")).not.toContain("Showing");
    state.servers = [
      { id: "env-1", label: "Studio Mac" },
      { id: "env-2", label: "Office box" },
    ];
    expect(screen("held")).toContain(PANEL.showing("Studio Mac"));
  });

  it("says it is reconnecting instead of passing old rows off as current", () => {
    expect(screen("held")).not.toContain(PANEL.reconnecting);
    state.connected = false;
    expect(screen("held")).toContain(PANEL.reconnecting);
  });

  it("reads nothing for someone below the owner level", () => {
    state.permitted = false;
    const html = screen("blocks");
    expect(html).toContain(PANEL.notPermitted);
    expect(reads.filter(([name]) => name !== "permission")).toEqual([]);
  });

  it("offers the switch in Settings to the owner level, and the way in once it is on", () => {
    const settings = () =>
      renderToStaticMarkup(<KinDeveloperSettings environmentId={environmentId} orgId={orgId} />);
    expect(settings()).toContain(KIN_DEVELOPER_COPY.setting);
    expect(settings()).toContain(PANEL.open);
    state.on = false;
    expect(settings()).not.toContain(PANEL.open);
    state.permitted = false;
    expect(settings()).toBe("");
  });
});

const agent = {
  _tag: "agent" as const,
  agentId: KinAgentId.make("chief"),
  memberId: KinMemberId.make("m-chief"),
  ownerPersonId: KinPersonId.make("owner"),
  threadId: ThreadId.make("thread"),
};
const person = {
  _tag: "human" as const,
  personId: KinPersonId.make("owner"),
  memberId: KinMemberId.make("m-owner"),
};
const message = (id: string, author: typeof agent | typeof person, wakeupId?: string) =>
  ({
    messageId: KinMessageId.make(id),
    orgId,
    author,
    ...(wakeupId === undefined ? {} : { sourceWakeupId: KinWakeupId.make(wakeupId) }),
  }) as unknown as KinMessage;
const reply = message("m-2", agent, "w-1");
const unanswered = message("m-3", person);
const messages = [message("m-1", person), reply, unanswered];
const working = { agentId: "chief", wakeupId: "w-1", state: "working" } as unknown as KinPresence;

function Probe(props: {
  readonly message: KinMessage;
  readonly presence?: ReadonlyArray<KinPresence>;
  readonly connected?: boolean;
}) {
  const row = useKinDeveloperSheetRow(environmentId, props.message, {
    chatId: KinChatId.make("chat-1"),
    messages,
    presence: props.presence ?? [],
    connected: props.connected ?? true,
  });
  return <span>{row?.label ?? "none"}</span>;
}
const sheetRow = (props: Parameters<typeof Probe>[0]) =>
  renderToStaticMarkup(<Probe {...props} />).replace(/<\/?span>/g, "");

describe("the developer row in a message's long-press sheet", () => {
  it("opens a finished reply or an unanswered message for a developer", () => {
    expect(sheetRow({ message: reply })).toBe(PANEL.turnHint);
    expect(sheetRow({ message: unanswered })).toBe(PANEL.messageHint);
  });

  it("is not there for a teammate, while the agent works, or while disconnected", () => {
    expect(sheetRow({ message: reply, presence: [working] })).toBe("none");
    expect(sheetRow({ message: unanswered, presence: [working] })).toBe("none");
    expect(sheetRow({ message: unanswered, connected: false })).toBe("none");
    state.permitted = false;
    expect(sheetRow({ message: reply })).toBe("none");
  });

  it("costs nothing with developer mode off: no permission check and no read", () => {
    state.on = false;
    expect(sheetRow({ message: reply })).toBe("none");
    expect(sheetRow({ message: unanswered })).toBe("none");
    expect(reads).toEqual([]);
  });
});
