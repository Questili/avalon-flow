import { avalonTaskDiscussCard } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import {
  EnvironmentId,
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  type AvalonPerson,
  type AvalonTaskDiscussion,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { nav, rpc, alerts, dims, inbox, leads } = vi.hoisted(() => ({
  nav: {
    routes: [] as Array<{ name: string; params?: Record<string, unknown> }>,
    dispatched: [] as Array<unknown>,
    backs: 0,
  },
  rpc: {
    calls: [] as Array<unknown>,
    answer: null as unknown,
  },
  alerts: [] as Array<string>,
  dims: { fontScale: 1 },
  inbox: { value: null as unknown },
  leads: { value: null as unknown },
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  ScrollView: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children, onPress, accessibilityLabel, className }: Props) => (
    <button
      type="button"
      aria-label={accessibilityLabel as string}
      data-class={className as string}
      onClick={onPress as () => void}
    >
      {children}
    </button>
  ),
  useWindowDimensions: () => dims,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string, params: unknown) => ({ type: "push", name, params }) },
  CommonActions: { reset: (state: unknown) => ({ type: "reset", state }) },
  useNavigation: () => ({
    getState: () => ({ routes: nav.routes }),
    goBack: () => {
      nav.backs += 1;
    },
    dispatch: (action: unknown) => nav.dispatched.push(action),
    navigate: (name: string, params: unknown) =>
      nav.dispatched.push({ type: "navigate", name, params }),
  }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => (atom === leads ? leads.value : inbox.value),
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    rpc.calls.push(value);
    return rpc.answer;
  },
}));
vi.mock("../state/avalonClient", () => ({
  avalonClient: { workDiscuss: {}, inbox: () => ({}), leads: () => leads },
}));
vi.mock("../../../components/ui/Dialog", () => ({
  alert: (text: string) => alerts.push(text),
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/useBarInset", () => ({ useUnadjustedBottomInset: () => 0 }));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: Props) => <i data-symbol={name as string} />,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <i data-busy="true" />,
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ title, children }: Props) => (
    <section data-title={title as string}>{children}</section>
  ),
}));
vi.mock("../../../components/ui/RowPressable", () => ({
  RowPressable: ({ children, onPress, accessibilityLabel, disabled }: Props) => (
    <button
      type="button"
      aria-label={accessibilityLabel as string}
      disabled={disabled === true}
      onClick={onPress as () => void}
    >
      {children}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: ({ label, description, onPress }: Props) => (
    <button type="button" aria-label={label as string} onClick={onPress as () => void}>
      {label as string}
      {description === undefined ? null : ` (${description as string})`}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label }: Props) => <p>{label as string}</p>,
}));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ title, children }: Props) => (
    <dialog open aria-label={title as string}>
      {children}
    </dialog>
  ),
}));
vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => <i data-avatar="true" /> }));
vi.mock("../state/useAvalonPins", () => ({ useAvalonPinZones: () => ({ zone: "UTC" }) }));
vi.mock("../state/useAvalonWork", () => ({
  useAvalonTaskPinToggle: () => ({
    allowed: false,
    busy: false,
    label: "Mark done",
    notice: null,
    toggle: () => {},
    dismiss: () => {},
  }),
}));
vi.mock("./AvalonTasksUndoToast", () => ({ AvalonTasksUndoToast: () => null }));
vi.mock("../state/useAvalonOpenChat", () => ({
  useAvalonOpenChat: () => (_env: unknown, _org: unknown, chatId: string, draft?: string) =>
    nav.dispatched.push({ type: "navigate", name: "AvalonChat", params: { chatId, draft } }),
  useAvalonOpenAgentChat:
    () => async (_env: unknown, _org: unknown, agentId: string, draft?: string) => {
      nav.dispatched.push({
        type: "navigate",
        name: "AvalonChat",
        params: { chatId: `made-${agentId}`, draft },
      });
      return null;
    },
}));
vi.mock("../../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-08T10:00:00.000Z"),
}));

import { useAvalonAskRecord, useAvalonAskSpace } from "../state/useAvalonAskRecord";
import { AvalonChatTaskPin } from "./AvalonChatTaskPin";
import {
  AvalonTaskChatHits,
  AvalonTaskDiscussPicker,
  AvalonTaskDiscussRow,
  avalonTaskChatOpen,
  useAvalonTaskChatHits,
  useAvalonTaskDiscuss,
  useAvalonTaskRowChat,
} from "./AvalonTaskDiscuss";
import { AvalonUnreadButton } from "./AvalonUnreadPill";

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");
const itemKey = AvalonRecordKey.make("W-12");
const me = AvalonPersonId.make("person-mira");
const priya = AvalonPersonId.make("person-priya");
const daniel = AvalonPersonId.make("person-daniel");
const chatId = AvalonChatId.make("chat-task-1");
const now = new Date("2026-12-08T10:00:00.000Z");
const member = (personId: AvalonPersonId, name: string) => ({
  principal: { _tag: "person" as const, personId },
  name,
});
const discussion = (over: Partial<AvalonTaskDiscussion> = {}): AvalonTaskDiscussion => ({
  chatId,
  unread: 2,
  lastMessage: {
    body: "Could the summary move above the picker?",
    author: { _tag: "person", personId: priya },
    authorName: "Priya Nair",
    at: "2026-12-08T09:30:00.000Z",
    attachmentCount: 1,
    attachmentName: "confirm-step.png",
  },
  members: [member(me, "Mira"), member(priya, "Priya"), member(daniel, "Daniel")],
  ...over,
});
const cardOf = (over: Partial<Parameters<typeof avalonTaskDiscussCard>[0]> = {}) => {
  const card = avalonTaskDiscussCard({
    discussion: discussion(),
    state: "doing",
    me,
    canDiscuss: true,
    now,
    ...over,
  });
  if (card === null) throw new Error("no card");
  return card;
};
const people: ReadonlyArray<AvalonPerson> = [
  { personId: me, orgId, handle: "mira", displayName: "Mira Chen", githubLogin: null },
  { personId: priya, orgId, handle: "priya", displayName: "Priya Nair", githubLogin: null },
];
const names = {
  people: new Map(),
  agents: new Map([["agent-milo", "Milo"]]),
  me,
  zone: "UTC",
};

let root: Root;
let host: HTMLDivElement;
const render = async (node: ReactNode) => {
  await act(async () => root.render(node));
  return host;
};
const press = async (label: string) => {
  const button = [...host.querySelectorAll("button")].find((one) =>
    (one.getAttribute("aria-label") ?? "").startsWith(label),
  );
  if (button === undefined) throw new Error(`no button "${label}" in ${host.innerHTML}`);
  await act(async () => button.click());
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  nav.routes = [{ name: "AvalonWorkItem", params: { task: "W-12" } }];
  nav.dispatched = [];
  nav.backs = 0;
  rpc.calls = [];
  rpc.answer = null;
  leads.value = AsyncResult.success({ leads: [] });
  alerts.length = 0;
  dims.fontScale = 1;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("the Discuss card", () => {
  it("shows the chat's newest message, its file, who is in it and the unread count", async () => {
    const html = (
      await render(<AvalonTaskDiscussRow card={cardOf()} busy={false} onOpen={() => {}} />)
    ).innerHTML;
    expect(html).toContain('data-title="Discuss"');
    expect(html).toContain("Priya Nair");
    expect(html).toContain("Could the summary move above the picker?");
    expect(html).toContain("confirm-step.png");
    // The reader is in it, so the footer says so; the author isn't named twice in a two-person chat.
    expect(html).toContain("You, Priya and Daniel");
    expect(html).toContain(">2<");
    expect(host.querySelector("button")?.getAttribute("aria-label")).toContain("2 unread messages");
  });

  it("before anyone discussed the task, names who the chat would be with", async () => {
    const card = cardOf({ discussion: discussion({ chatId: null, unread: 0, lastMessage: null }) });
    const html = (await render(<AvalonTaskDiscussRow card={card} busy={false} onOpen={() => {}} />))
      .innerHTML;
    expect(html).toContain("Start a chat with Priya and Daniel");
    expect(html).not.toContain(">2<");
  });

  it("on a task with only the reader, says to pick who to talk it over with", async () => {
    const card = cardOf({
      discussion: discussion({
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: [member(me, "Mira")],
      }),
    });
    const html = (await render(<AvalonTaskDiscussRow card={card} busy={false} onOpen={() => {}} />))
      .innerHTML;
    expect(html).toContain("Start a chat");
    expect(html).toContain("Only you are on this task. Pick who to talk it over with.");
  });

  it("on a dropped task, keeps the chat to read and says it is read only", async () => {
    const html = (
      await render(
        <AvalonTaskDiscussRow card={cardOf({ state: "dropped" })} busy={false} onOpen={() => {}} />,
      )
    ).innerHTML;
    expect(html).toContain("This task was dropped, so its chat is read only.");
  });

  it("for a reader not in the chat, says opening it adds them", async () => {
    const card = cardOf({ discussion: discussion({ members: [member(priya, "Priya")] }) });
    const html = (await render(<AvalonTaskDiscussRow card={card} busy={false} onOpen={() => {}} />))
      .innerHTML;
    expect(html).toContain("You're not in this chat yet. Opening it adds you.");
    expect(html).not.toContain(">2<");
  });
});

function Harness(props: {
  readonly card: ReturnType<typeof cardOf>;
  readonly onOpened?: () => void;
}) {
  const asker = useAvalonAskRecord(
    { environmentId, orgId },
    { key: itemKey, title: "Finalize the picker screens", task: true },
  );
  const discuss = useAvalonTaskDiscuss({
    environmentId,
    orgId,
    itemKey,
    onOpened: props.onOpened ?? (() => {}),
  });
  return (
    <>
      <AvalonTaskDiscussRow
        card={props.card}
        busy={discuss.busy}
        onOpen={() => discuss.open(props.card)}
      />
      {discuss.solo === null ? null : (
        <AvalonTaskDiscussPicker
          solo={discuss.solo}
          people={people}
          names={names}
          busy={discuss.busy}
          agents={asker.agents}
          onAgent={asker.open}
          onTeammate={discuss.withTeammate}
          onClose={discuss.closePicker}
        />
      )}
    </>
  );
}

function AskSpace() {
  const [item] = useAvalonAskSpace({ environmentId, orgId }, { space: "sales", title: "Sales" });
  if (item === undefined) return null;
  const choices = "items" in item ? item.items : [item];
  return choices.map((choice) =>
    "onPress" in choice ? (
      <button key={choice.id} type="button" aria-label={choice.title} onClick={choice.onPress}>
        {choice.title}
      </button>
    ) : null,
  );
}

const pushed = () =>
  nav.dispatched.map((action) => {
    const { name, params } = action as { name: string; params: { chatId?: string } };
    return `${name}:${params.chatId ?? ""}`;
  });

describe("opening a task's chat", () => {
  it("opens a chat the reader is in at once, asking the host nothing", async () => {
    await render(<Harness card={cardOf()} />);
    await press("Priya Nair");
    expect(rpc.calls).toEqual([]);
    expect(pushed()).toEqual([`AvalonChat:${chatId}`]);
  });

  it("goes back to the chat when the task was opened from that chat, so Back never loops", async () => {
    nav.routes = [
      { name: "AvalonChat", params: { chatId } },
      { name: "AvalonWorkItem", params: { task: "W-12" } },
    ];
    await render(<Harness card={cardOf()} />);
    await press("Priya Nair");
    expect(nav.backs).toBe(1);
    expect(nav.dispatched).toEqual([]);
  });

  it("asks the host to make the chat on first use, then opens it", async () => {
    const opened = vi.fn();
    rpc.answer = AsyncResult.success({ _tag: "chat", chat: { chatId }, created: true });
    const card = cardOf({ discussion: discussion({ chatId: null, unread: 0, lastMessage: null }) });
    await render(<Harness card={card} onOpened={opened} />);
    await press("Start a chat with");
    expect(rpc.calls).toEqual([{ environmentId, input: { orgId, key: itemKey, direct: {} } }]);
    expect(opened).toHaveBeenCalledOnce();
    expect(pushed()).toEqual([`AvalonChat:${chatId}`]);
  });

  it("on a one-person task, offers the reader's agent and teammates, and starts a chat with the one picked", async () => {
    const agentChat = AvalonChatId.make("chat-agent");
    rpc.answer = AsyncResult.success({
      _tag: "solo",
      agentChatId: agentChat,
      agentId: AvalonAgentId.make("agent-milo"),
      task: {},
    });
    const card = cardOf({
      discussion: discussion({
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: [member(me, "Mira")],
      }),
    });
    await render(<Harness card={card} />);
    await press("Start a chat");
    const sheet = host.querySelector("dialog");
    expect(sheet?.getAttribute("aria-label")).toBe("Discuss with");
    expect(sheet?.querySelector('[data-title="Direct chat"]')?.textContent).toBe("Milo");
    expect(sheet?.innerHTML).toContain("Priya Nair");
    // The reader never picks themself.
    expect(sheet?.innerHTML).not.toContain("Mira Chen");
    rpc.answer = AsyncResult.success({
      _tag: "direct",
      chatId,
      task: { key: itemKey, title: "Finalize the picker screens" },
    });
    await press("Priya Nair");
    expect(rpc.calls.at(-1)).toEqual({
      environmentId,
      input: { orgId, key: itemKey, direct: { personId: priya } },
    });
    expect(pushed()).toEqual([`AvalonChat:${chatId}`]);
    expect(host.querySelector("dialog")).toBeNull();
  });

  it("opens the holder agent directly, never a different recently used chat", async () => {
    const owner = { _tag: "agent" as const, agentId: AvalonAgentId.make("agent-finance") };
    rpc.answer = AsyncResult.success({
      _tag: "solo",
      agentChatId: AvalonChatId.make("chat-milo"),
      agentId: AvalonAgentId.make("agent-milo"),
      task: { key: itemKey, title: "Review estimate", holder: owner },
    });
    const card = cardOf({
      owner,
      nameOf: () => "Finance",
      discussion: discussion({
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: [member(me, "Mira")],
      }),
    });
    await render(<Harness card={card} />);
    await press("Open a direct chat with Finance");
    expect(pushed()).toEqual(["AvalonChat:made-agent-finance"]);
    expect(host.querySelector("dialog")).toBeNull();
  });

  it("on a one-person task, picking the agent opens the reader's own chat with it", async () => {
    // The host can know about the new direct chat before the directory does.
    leads.value = AsyncResult.success({
      leads: [],
      messageable: [{ agentId: AvalonAgentId.make("agent-milo"), name: "Milo", intro: "" }],
    });
    const agentChat = AvalonChatId.make("chat-agent");
    rpc.answer = AsyncResult.success({
      _tag: "solo",
      agentChatId: agentChat,
      agentId: AvalonAgentId.make("agent-milo"),
      task: {},
    });
    const card = cardOf({
      discussion: discussion({
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: [member(me, "Mira")],
      }),
    });
    await render(<Harness card={card} />);
    await press("Start a chat");
    expect(host.querySelector('dialog [data-title="Direct chat"]')?.textContent).toBe("Milo");
    await press("Milo");
    expect(rpc.calls).toHaveLength(1);
    expect(pushed()).toEqual([`AvalonChat:${agentChat}`]);
    // It opens ready to talk about the task: the task is named in the box.
    const { params } = nav.dispatched[0] as { params: { draft?: string } };
    expect(params.draft).toMatchObject({ key: itemKey, title: "Finalize the picker screens" });
  });

  it.each(["discussion", "directory"])(
    "on a solo task without a chat, makes one for the agent listed by the %s",
    async (source) => {
      const agentId = AvalonAgentId.make("agent-milo");
      if (source === "directory") {
        leads.value = AsyncResult.success({
          leads: [],
          messageable: [{ agentId, name: "Milo", intro: "" }],
        });
      }
      rpc.answer = AsyncResult.success({
        _tag: "solo",
        agentChatId: null,
        agentId: source === "discussion" ? agentId : null,
        task: {},
      });
      const card = cardOf({
        discussion: discussion({
          chatId: null,
          unread: 0,
          lastMessage: null,
          members: [member(me, "Mira")],
        }),
      });
      await render(<Harness card={card} />);
      await press("Start a chat");
      expect(host.querySelector('dialog [data-title="Direct chat"]')?.textContent).toBe("Milo");
      await press("Milo");
      expect(pushed()).toEqual(["AvalonChat:made-agent-milo"]);
      const { params } = nav.dispatched[0] as { params: { draft?: string } };
      expect(params.draft).toMatchObject({ key: itemKey, title: "Finalize the picker screens" });
    },
  );

  it("says so plainly when the host refuses", async () => {
    rpc.answer = AsyncResult.failure(Cause.fail(new Error("refused")));
    const card = cardOf({ discussion: discussion({ chatId: null, unread: 0, lastMessage: null }) });
    await render(<Harness card={card} />);
    await press("Start a chat with");
    expect(alerts).toHaveLength(1);
    expect(nav.dispatched).toEqual([]);
  });
});

describe("the task pinned on top of its chat", () => {
  const task = {
    key: itemKey,
    title: "Finalize the picker screens",
    state: "doing" as const,
    dueAt: "2026-12-09T00:00:00.000Z",
    dueAllDay: true,
    late: false,
    closedAt: null,
    steps: { done: 1, total: 2 },
  };

  it("says where the task stands, when it is due and its steps; a tap opens the task", async () => {
    const open = vi.fn();
    await render(<AvalonChatTaskPin task={task} zones={{ zone: "UTC" }} onOpen={open} />);
    const shown = host.textContent ?? "";
    expect(shown).toContain("In progress");
    expect(shown).toContain("1 of 2 steps");
    expect(shown).toMatch(/Due /);
    // Its icon is the task's own state, as on the task's row.
    expect(host.innerHTML).toContain('data-symbol="ellipsis.circle"');
    await press("Finalize the picker screens");
    expect(open).toHaveBeenCalledOnce();
  });

  it("never repeats the title the chat's bar already shows", async () => {
    await render(<AvalonChatTaskPin task={task} zones={{ zone: "UTC" }} onOpen={() => {}} />);
    expect(host.textContent).not.toContain("Finalize the picker screens");
  });

  it("says Not started rather than Open, and goes quiet once dropped", async () => {
    await render(
      <AvalonChatTaskPin
        task={{ ...task, state: "open" }}
        zones={{ zone: "UTC" }}
        onOpen={() => {}}
      />,
    );
    expect(host.textContent).toContain("Not started");
    await render(
      <AvalonChatTaskPin
        task={{ ...task, state: "dropped" }}
        zones={{ zone: "UTC" }}
        onOpen={() => {}}
      />,
    );
    expect(host.textContent).toBe("Dropped");
    expect(host.innerHTML).toContain('data-symbol="circle.dashed"');
  });

  it("names who holds it and its next step when the host sends them", async () => {
    await render(
      <AvalonChatTaskPin
        task={{
          ...task,
          steps: { done: 1, total: 3 },
          holderName: "Priya",
          nextStep: "Fire a tile",
        }}
        zones={{ zone: "UTC" }}
        onOpen={() => {}}
      />,
    );
    expect(host.textContent).toMatch(
      /^In progress · Priya · Due .+ · 1 of 3 stepsNext: Fire a tile$/,
    );
  });

  it("says it is late once the task is", async () => {
    await render(
      <AvalonChatTaskPin
        task={{ ...task, dueAt: "2026-12-05T00:00:00.000Z", late: true }}
        zones={{ zone: "UTC" }}
        onOpen={() => {}}
      />,
    );
    expect(host.textContent).toMatch(/Late, due /);
  });
});

describe("task chats in search", () => {
  const ref = {
    key: itemKey,
    title: "Print the old brochure run",
    state: "dropped" as const,
    dueAt: null,
    dueAllDay: true,
    late: false,
    closedAt: null,
  };

  it("leaves out a done or dropped task's chat unless closed ones are asked for", () => {
    expect(avalonTaskChatOpen(ref)).toBe(false);
    expect(avalonTaskChatOpen({ ...ref, state: "done" })).toBe(false);
    expect(avalonTaskChatOpen({ ...ref, state: "doing" })).toBe(true);
  });

  it("only reopens task chats from the live, authorized inbox and keeps search below them", async () => {
    nav.routes = [{ name: "AvalonChats" }, { name: "AvalonSearch" }];
    const value = { chats: [{ orgId, chatId, unread: 0, task: { ...ref, state: "doing" } }] };
    function Results() {
      const hits = useAvalonTaskChatHits(environmentId, orgId, "brochure", false);
      return <AvalonTaskChatHits environmentId={environmentId} orgId={orgId} hits={hits} />;
    }
    inbox.value = AsyncResult.success({ value, live: false });
    await render(<Results />);
    expect(host.textContent).toBe("");
    inbox.value = AsyncResult.success({ value, live: true });
    await render(<Results />);
    await press("Print the old brochure run");
    expect(nav.dispatched).toEqual([
      { type: "push", name: "AvalonChat", params: { environmentId, orgId, chatId } },
    ]);
    inbox.value = AsyncResult.success({ value, live: true, access: "ended" });
    await render(<Results />);
    expect(host.textContent).toBe("");
    inbox.value = null;
  });
});

describe("a task row's unread pill", () => {
  it("is its own 44-point target that opens the chat", async () => {
    const open = vi.fn();
    await render(<AvalonUnreadButton count={3} label="3 unread messages" onPress={open} />);
    const button = host.querySelector("button");
    expect(button?.getAttribute("data-class")).toContain("min-h-11 min-w-11");
    expect(button?.textContent).toBe("3");
    await press("3 unread messages");
    expect(open).toHaveBeenCalledOnce();
  });

  it("leaves no empty tap target once the chat is read", async () => {
    const open = vi.fn();
    await render(<AvalonUnreadButton count={0} label="Task chat" onPress={open} />);
    expect(host.querySelector("button")).toBeNull();
  });

  it("shows only unread chats and follows the live inbox over a stale list count", async () => {
    function Probe(props: { readonly discussion: AvalonTaskDiscussion }) {
      const rowChat = useAvalonTaskRowChat(environmentId, orgId);
      const chat = rowChat(itemKey, props.discussion);
      return chat === null ? null : (
        <AvalonUnreadButton count={chat.unread} label={chat.label} onPress={chat.onOpen} />
      );
    }

    // Non-member: host includes chatId with unread 0, inbox does not hold the chat.
    inbox.value = AsyncResult.success({ value: { chats: [], waiting: [] } });
    await render(<Probe discussion={discussion({ unread: 0, lastMessage: null })} />);
    expect(host.querySelector("button")).toBeNull();

    const live = (unread: number) =>
      AsyncResult.success({
        value: {
          chats: [
            {
              chatId,
              orgId,
              kind: "task",
              task: { key: itemKey },
              unread,
              lastMessagePreview: null,
            },
          ],
          waiting: [],
        },
      });
    inbox.value = live(0);
    await render(<Probe discussion={discussion({ unread: 2 })} />);
    expect(host.querySelector("button")).toBeNull();

    inbox.value = live(1);
    await render(<Probe discussion={discussion({ unread: 0 })} />);
    await press("1 unread message");
    expect(nav.dispatched.at(-1)).toEqual({
      type: "navigate",
      name: "AvalonChat",
      params: {
        environmentId: String(environmentId),
        orgId: String(orgId),
        chatId: String(chatId),
      },
    });
    inbox.value = null;
  });
});

describe("asking about a Space", () => {
  const milo = { agentId: AvalonAgentId.make("agent-milo"), name: "Milo", intro: "" };
  const finance = { agentId: AvalonAgentId.make("agent-finance"), name: "Finance", intro: "" };
  const space = { _tag: "space", space: "sales", title: "Sales" };

  it("opens the only agent's chat, or the one picked, with the Space attached", async () => {
    leads.value = AsyncResult.success({ leads: [], messageable: [milo] });
    await render(<AskSpace />);
    await press("Ask about this Space");
    leads.value = AsyncResult.success({ leads: [], messageable: [milo, finance] });
    await render(<AskSpace />);
    await press("Finance");
    expect(nav.dispatched.map((action) => (action as { params: unknown }).params)).toEqual([
      { chatId: "made-agent-milo", draft: space },
      { chatId: "made-agent-finance", draft: space },
    ]);
  });
});
