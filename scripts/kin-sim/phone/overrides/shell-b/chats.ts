import { KinOrgsListResult, type KinChatSummary } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  defect,
  hang,
  inbox,
  inboxRows,
  mainChat,
  orgs,
  reject,
  replace,
  seedFor,
  snapshot,
  waitingRules,
} from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle } from "../../../types.ts";
import {
  area,
  company,
  ownerAccess,
  setupOffline,
  shot,
  tap,
  type,
  unavailable,
  wait,
  type Recipe,
} from "./shared.ts";

const decodeDirectory = Schema.decodeUnknownSync(KinOrgsListResult);
const home = (text: string, extras: Partial<Omit<Recipe, "route">> = {}) =>
  shot("kin", text, extras);
const row = (text: string, extras: Partial<Omit<Recipe, "route">> = {}) =>
  home(text, { witness: { text, aboveDock: true }, ...extras });
const transform =
  (change: (chosen: KinChatSummary) => KinChatSummary, finance = false) =>
  async (sim: SimHandle) => {
    const seed = await seedFor(sim);
    const id = seed.agents[finance ? "finance" : "chief"]?.ownerChatId;
    const source = (await inboxRows(sim)).find((one) => one.chatId === id);
    if (!source) throw new Error("Expected the seeded agent's chat");
    await sim.setRules([replace(inbox, snapshot([change(source)]))]);
  };
const changeMember = (
  source: KinChatSummary,
  patch: { pinnedAt?: string; mutedUntil?: string },
) => ({
  ...source,
  members: source.members.map((member) =>
    member.principal._tag === "person" ? { ...member, ...patch } : member,
  ),
});
const at = "2026-12-05T12:00:00.000Z";
const quietPin = transform(
  (source) => ({
    ...source,
    title: "Fixture paper planning",
    lastMessage: null,
    lastMessageAt: null,
    unread: 0,
    kind: "project_group",
  }),
  true,
);
const pinHold = {
  do: "longpress" as const,
  target: 'label="Fixture paper planning, group. No messages yet."',
  ms: 800,
};
const waiting = async (sim: SimHandle, noRows: boolean) => {
  const seed = await seedFor(sim);
  const chats = await inboxRows(sim);
  const first = chats.find((one) => one.chatId === seed.agents.chief?.ownerChatId);
  if (!first) throw new Error("Expected Chief's seeded inbox row");
  await sim.setRules(
    waitingRules(noRows ? [] : chats, [
      {
        waitingId: "fixture-paper-reply",
        orgId: first.orgId,
        chatId: first.chatId,
        personId: seed.people.owner!.personId,
        messageId: first.lastMessage?.messageId ?? null,
        widgetId: null,
        reason: "question",
        createdAt: at,
        resolvedAt: null,
        resolution: null,
        question: "What paper should the proof use?",
      },
    ]),
  );
};

const armWaiting = async (sim: SimHandle) => {
  if (!sim.events) throw new Error("Waiting setup requires the simulator event stream");
  const requestText = "Hold the Ambermill print proof";
  const controller = new AbortController();
  const events = await sim.events(
    AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
  );
  const accepted = async () => {
    let request: { id: string; conn: string } | undefined;
    for await (const event of events) {
      if (event.method !== "kin.messages.send") continue;
      if (
        event.kind === "request" &&
        event.conn &&
        event.id &&
        typeof event.payload === "object" &&
        event.payload !== null &&
        "body" in event.payload &&
        typeof event.payload.body === "string" &&
        event.payload.body.includes(requestText)
      ) {
        request = { id: event.id, conn: event.conn };
      }
      if (
        event.kind === "exit" &&
        request &&
        request.id === event.id &&
        request.conn === event.conn
      ) {
        if (!event.ok) throw new Error("The fixture did not accept the scripted hold");
        return;
      }
    }
    throw new Error("No acknowledged message started the scripted hold");
  };
  try {
    await Promise.race([
      accepted(),
      sim
        .agentSay({
          person: "meera",
          agent: "chief",
          say: requestText,
          reply: "The Ambermill print proof is ready.",
          holdSeconds: 60,
        })
        .then(() => {
          throw new Error("The scripted hold finished before capture was armed");
        }),
    ]);
  } finally {
    controller.abort();
  }
};
const ensureCompany = async (sim: SimHandle) => {
  const seed = await seedFor(sim);
  await sim.rpc("owner", "kin.groups.setCompany", { leadAgentId: seed.agents.chief!.agentId });
};
const roomLine = row("You,", {
  setup: ensureCompany,
  witness: {
    text: "Company chat",
    alongside: [{ text: "You,", inViewport: true }],
    aboveDock: true,
  },
});

export const chatRecipes = area("chats", {
  "loading-slow": unavailable(
    "KinChatListBody always supplies KinChatRowSkeletons to KinScreenState. The slow timer belongs to the default KinLoading component, which Chats does not mount.",
  ),
  "offline-reconnect-failed": home("Couldn't reconnect to Avalon Flow", {
    steps: [tap("Reconnect")],
  }),
  "offline-reconnecting": home("Reconnecting…", { setup: setupOffline, steps: [tap("Reconnect")] }),
  "no-host": home("Avalon Flow isn't on that computer", {
    rules: [defect(orgs, "Unknown request tag: kin.orgs.list")],
  }),
  "no-host-unreachable": home("Can't reach your Avalon Flow"),
  "no-host-teammate": home("Ask your team whether your Avalon Flow moved", {
    rules: [defect(orgs, "Unknown request tag: kin.orgs.list")],
  }),
  "no-host-teammate-unreachable": home("Can't reach your team's Avalon Flow"),
  "unauthorized-teammate": home("Your access to Avalon Flow has ended"),
  "no-identity": home("You're not in Avalon Flow on this server yet"),
  "no-identity-teammate": home("You're not on this team yet"),
  "stale-offline": home("Offline. Last updated"),
  "stale-disconnected": home("Updating. Last updated", { rules: [hang(inbox)] }),
  "stand-in": unavailable(
    "Requires a second separately paired invented host. The assigned single-host capture rejects stand-in labels to avoid exposing an unrelated saved host.",
  ),
  "empty-teammate": home("When someone on your team starts a chat with you"),
  "empty-with-agent-rows": row("Agents you can message", {
    witness: {
      text: "Message Chief of staff",
      alongside: [{ text: "Agents you can message", inViewport: true }],
      aboveDock: true,
    },
  }),
  "company-row": roomLine,
  "waiting-banner": row("Waiting on you", { setup: (sim) => waiting(sim, true) }),
  "waiting-banner-in-list": row("Waiting on you", {
    setup: (sim) => waiting(sim, false),
    witness: {
      text: "Waiting on you",
      alongside: [{ text: "Chief of staff, inViewport: true }, { text: agent", inViewport: true }],
      aboveDock: true,
    },
  }),
  "joined-name-banner": row("Joined as Meera Iyer", {
    as: "co-owner",
    freshJoin: true,
    witness: {
      text: "Joined as Meera Iyer",
      aboveDock: true,
      alongside: [
        { text: "Keep this name", inViewport: true },
        { text: "Change name", inViewport: true },
      ],
    },
  }),
  "out-of-dock": row("Clients", {
    setup: async (sim) => {
      const access = await ownerAccess(sim);
      const section = access.shell?.sections.find((section) => section.id === "clients");
      await sim.setRules([
        replace("kin.access.me", {
          ...access,
          shell: {
            rev: (access.shell?.rev ?? 0) + 1,
            sections: [
              ...(access.shell?.sections ?? []).filter((item) => item.id !== "clients"),
              { ...section, id: "clients", on: true, dock: false },
            ],
          },
        }),
      ]);
    },
    witness: { text: "Clients", type: "Button", aboveDock: true },
  }),
  "entry-rows-coding-home": row("Team", {
    witness: { text: "Team", alongside: [{ text: "Memory", inViewport: true }] },
  }),
  "open-agent-failed": home("Opening an agent was refused", {
    steps: [tap("Message Chief of staff")],
    rules: [
      replace(inbox, snapshot()),
      reject("kin.chats.createDirect", "invalid_state", "Opening an agent was refused."),
    ],
  }),
  "pin-failed": unavailable(
    "The Chats row delegates a pin refusal to useAtomCommand's console reporter. Its failed command log is not an on-screen toast.",
  ),
  "new-menu-person-only": home("Message someone", {
    steps: [tap("New")],
    witness: { text: "Message someone", absentText: ["New group", "New agent", "Add teammate"] },
  }),
  "new-menu-full": home("New group", {
    steps: [tap("New")],
    witness: {
      text: "New group",
      alongside: [
        { text: "New agent", inViewport: true },
        { text: "Add teammate", inViewport: true },
      ],
    },
  }),
  "row.untitled": row("Print planning group", {
    setup: transform((source) => ({
      ...source,
      title: null,
      kind: "project_group",
      lastAuthorName: "Print planning group",
      lastMessage:
        source.lastMessage === null
          ? null
          : { ...source.lastMessage, body: "Ambermill paper sample" },
    })),
  }),
  "row.read": row("Read paper sample", {
    setup: transform((source) => ({
      ...source,
      unread: 0,
      lastMessage:
        source.lastMessage === null ? null : { ...source.lastMessage, body: "Read paper sample" },
    })),
    witness: { text: "Read paper sample", absentText: [" unread"], aboveDock: true },
  }),
  "row.pinned": row("Pinned.", {
    setup: transform((source) => changeMember(source, { pinnedAt: at }), true),
  }),
  "row.retired-agent": row("Retired", {
    setup: async (sim) => {
      const seed = await seedFor(sim);
      const directory = decodeDirectory(await sim.rpc("owner", orgs));
      await transform(
        (source) => ({ ...source, lastMessage: null, lastMessageAt: null, unread: 1 }),
        true,
      )(sim);
      await sim.addRule(
        replace(orgs, {
          ...directory,
          orgs: directory.orgs.map((org) => ({
            ...org,
            agents: org.agents.map((agent) =>
              agent.agentId === seed.agents.finance?.agentId ? { ...agent, retired: true } : agent,
            ),
          })),
        }),
      );
    },
  }),
  "row.waiting": shot(company + "/chats", "1 waiting", {
    as: "co-owner",
    freshJoin: true,
    setup: armWaiting,
    resolveRoute: async (sim, base) =>
      base + "/" + encodeURIComponent(await mainChat(sim, "co-owner")),
    steps: [
      wait("Stop"),
      type("Message Chief of staff", "Use recycled paper for the fixture proof."),
      { do: "longpress", target: 'label="Send"', ms: 800 },
      tap("Send after the reply"),
      tap("Back"),
    ],
    witness: { text: "1 waiting", aboveDock: true },
  }),
  "row.working": row("Working.", { setup: transform((source) => ({ ...source, working: true })) }),
  "row.author-prefix": row("Dev Malhotra: Ambermill printer proof", {
    setup: transform((source) => ({
      ...source,
      title: "Print planning",
      kind: "project_group",
      lastAuthorName: "Dev Malhotra",
      lastMessage:
        source.lastMessage === null
          ? null
          : { ...source.lastMessage, body: "Ambermill printer proof" },
    })),
  }),
  "row.muted": row("Muted.", {
    setup: transform((source) => changeMember(source, { mutedUntil: "2099-01-01T00:00:00.000Z" })),
  }),
  "row.needs-you": row("Needs you.", { setup: (sim) => waiting(sim, false) }),
  "row.quiet-new": row("New messages.", {
    setup: transform((source) => ({
      ...changeMember(source, { mutedUntil: "2099-01-01T00:00:00.000Z" }),
      unread: 0,
      fresh: true,
    })),
  }),
  "row.no-time": row("No messages yet.", {
    setup: transform((source) => ({
      ...source,
      lastMessageAt: null,
      lastMessage: null,
      unread: 0,
    })),
  }),
  "row.room-line": roomLine,
  "row.swipe-pin": home("Pin", {
    setup: quietPin,
    steps: [pinHold],
    witness: { text: "Pin", type: "Button" },
  }),
  skeleton: home("Loading chats", { rules: [hang(inbox)] }),
});
