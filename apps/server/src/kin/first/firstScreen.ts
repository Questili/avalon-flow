import {
  type EnvironmentAuthorizationError,
  type KinChatError,
  kinOwnerLevel,
  kinWhenParts,
  type KinChatListEvent,
  type KinChatSummary,
  type KinFirstChat,
  type KinFirstChats,
  type KinFirstTask,
  type KinFirstTasks,
  type KinLeadsListResult,
  type KinOrgId,
  type KinOrgsListResult,
  type KinPeopleListResult,
  type KinWaitingItem,
  type KinWorkListResult,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

/**
 * `kin.first.chats` and `kin.first.tasks`: what a teammate's first screen draws before the app
 * loads, built from the reads the app itself makes, so the same access applies. The row words
 * restate client-runtime's `kinChatListRows` and the Tasks list's by-move groups.
 */
type KinFirstError = KinChatError | EnvironmentAuthorizationError;
type Read<I, A> = (input: I) => Effect.Effect<A, KinFirstError, never>;
export interface KinFirstReads {
  readonly orgs: Read<Record<string, never>, KinOrgsListResult>;
  readonly leads: Read<{ readonly orgId: KinOrgId }, KinLeadsListResult>;
  readonly chats: (input: {
    readonly acceptPreview: true;
    readonly acceptWaitsFor: true;
  }) => Stream.Stream<KinChatListEvent, KinFirstError, never>;
  readonly work: Read<
    {
      readonly orgId: KinOrgId;
      readonly open: true;
      readonly limit: number;
      readonly acceptCompactRows: true;
      readonly byMove: true;
    },
    KinWorkListResult
  >;
  readonly people: Read<{ readonly orgId: KinOrgId }, KinPeopleListResult>;
  readonly timeZone: Read<{ readonly orgId: KinOrgId }, { readonly timeZone: string }>;
}

const plain = (markdown: string) =>
  markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

// The row shows one line; the rest of a long message is never drawn.
const cut = (text: string) => (text.length > 140 ? `${text.slice(0, 139)}…` : text);

function previewOf(chat: KinChatSummary): string {
  const last = chat.lastMessage;
  if (last === null) return "No messages yet";
  if (last.status === "deleted") return "Message deleted";
  if (last.kind === "system" && last.widgetId?.startsWith("memory-changes:")) return "Saved a note";
  if (last.kind === "system" && last.widgetId?.startsWith("deferral:")) return "Set a reminder";
  return cut(plain(chat.lastPreview?.gist ?? last.body)) || "Message";
}

const WAITING_TITLES: Record<string, string> = {
  approval: "Approval",
  decision: "Decision",
  question: "Question",
  suggestion: "Suggestion",
  mention: "Mention",
  mail: "Mail to send",
  draft: "Draft to approve",
};

function kinFirstChats(
  chats: ReadonlyArray<KinChatSummary>,
  waiting: ReadonlyArray<KinWaitingItem>,
  orgs: KinOrgsListResult,
  leads: KinLeadsListResult | null,
  now: number,
): KinFirstChats {
  const me = new Set(orgs.me.map((one) => one.personId));
  const agentNames = new Map(
    orgs.orgs.flatMap((org) => org.agents.map((agent) => [agent.agentId, agent.displayName])),
  );
  const retired = new Set(
    orgs.orgs.flatMap((org) => org.agents.filter((a) => a.retired).map((a) => a.agentId)),
  );
  const mine = waiting.filter((item) => item.waitsFor === undefined && item.resolvedAt === null);
  const rows = chats
    .filter((chat) => chat.archivedAt === null)
    .flatMap((chat): ReadonlyArray<KinFirstChat> => {
      const others = chat.members.filter(
        (m) =>
          m.leftAt === null && !(m.principal._tag === "person" && me.has(m.principal.personId)),
      );
      const agentMember =
        chat.kind === "direct" ? others.find((m) => m.principal._tag === "agent") : undefined;
      const agentId =
        agentMember?.principal._tag === "agent" ? agentMember.principal.agentId : null;
      const otherPerson = chat.members.find(
        (m) => m.principal._tag === "person" && !me.has(m.principal.personId),
      );
      const peopleChat = chat.kind === "direct" && agentId === null;
      // A people chat whose other person left, with nothing written since, is off the list.
      if (
        peopleChat &&
        otherPerson !== undefined &&
        otherPerson.leftAt !== null &&
        chat.unread === 0 &&
        (chat.lastMessage === null ||
          Date.parse(chat.lastMessage.createdAt) <= Date.parse(otherPerson.leftAt))
      )
        return [];
      const counterpart = others.find((m) => m.principal._tag === "agent") ?? others[0];
      const principal = counterpart?.principal;
      const last = chat.lastMessage;
      const author =
        last === null || last.status === "deleted"
          ? null
          : last.author._tag === "agent"
            ? (agentNames.get(last.author.agentId) ?? null)
            : last.author._tag !== "human"
              ? null
              : me.has(last.author.personId)
                ? "You"
                : (chat.lastAuthorName ?? null);
      const own = chat.members.find(
        (m) => m.leftAt === null && m.principal._tag === "person" && me.has(m.principal.personId),
      );
      const shownAuthor = author === "You" || chat.kind !== "direct" ? author : null;
      const muted =
        own?.mutedUntil !== undefined && own.mutedUntil !== null
          ? Date.parse(own.mutedUntil) > now
          : false;
      return [
        {
          chatId: chat.chatId,
          orgId: chat.orgId,
          title:
            chat.title ??
            (chat.kind !== "direct"
              ? "Chat"
              : agentId === null
                ? "Direct chat"
                : (agentNames.get(agentId) ?? "Direct chat")),
          seed:
            principal?._tag === "person" && chat.kind === "direct"
              ? `person:${principal.personId}`
              : chat.kind === "team_group" || chat.kind === "project_group"
                ? `chat:${chat.chatId}`
                : principal?._tag === "person"
                  ? `person:${principal.personId}`
                  : principal?._tag === "agent"
                    ? `agent:${principal.agentId}`
                    : `chat:${chat.chatId}`,
          ...(shownAuthor === null ? {} : { author: shownAuthor }),
          preview: previewOf(chat),
          at: chat.lastMessageAt,
          created: chat.createdAt,
          unread: chat.unread,
          ...(chat.working === true ? { working: true as const } : {}),
          ...(chat.fresh === true ? { fresh: true as const } : {}),
          ...(last === null ? { noMessages: true as const } : {}),
          ...(chat.teamId === "company" ? { company: true as const } : {}),
          ...(chat.teamId === "team-room" ? { teamRoom: true as const } : {}),
          ...(agentId !== null && retired.has(agentId) ? { retired: true as const } : {}),
          ...(agentId !== null && agentId === (leads?.teamAgentId ?? null)
            ? { main: true as const }
            : {}),
          ...(muted ? { muted: true as const } : {}),
          ...(own?.pinnedAt === undefined ? {} : { pinnedAt: own.pinnedAt }),
        },
      ];
    });
  const talking = new Set(
    chats
      .filter((c) => c.kind === "direct")
      .flatMap((c) =>
        c.members.flatMap((m) => (m.principal._tag === "agent" ? [m.principal.agentId] : [])),
      ),
  );
  const own = new Set((leads?.leads ?? []).map((lead) => lead.agentId));
  const listed =
    leads === null
      ? []
      : (leads.messageable ?? [
          ...leads.leads
            .filter((lead) => lead.retired === undefined)
            .map((lead) => ({ agentId: lead.agentId, name: lead.name, intro: "" })),
          ...(leads.contacts ?? []).filter((contact) => !own.has(contact.agentId)),
        ]);
  return {
    chats: rows,
    waiting: [...mine]
      .sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.waitingId.localeCompare(b.waitingId),
      )
      .map((item) => ({
        title: item.question ?? WAITING_TITLES[item.card ?? item.reason] ?? "Waiting on you",
        chatId: item.chatId,
      })),
    agents: listed
      .filter((agent) => !talking.has(agent.agentId))
      .map((agent) => ({
        agentId: agent.agentId,
        name: agent.name,
        ...("intro" in agent && typeof agent.intro === "string" && agent.intro.trim() !== ""
          ? { intro: cut(agent.intro.trim()) }
          : {}),
      })),
  };
}

const DAY_MS = 86_400_000;
const dayNumber = (at: number, zone: string) => {
  const parts = kinWhenParts(at, zone);
  return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS;
};
const WEEKDAYS: Record<string, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "20 days late", "Late" the same day, "Due today", "Due tomorrow", "Due Friday", "Due 3 Jan". */
function kinFirstDue(dueAt: string, late: boolean, zone: string, now: number): string {
  const due = Date.parse(dueAt);
  const days = dayNumber(due, zone) - dayNumber(now, zone);
  if (late) return days <= -2 ? `${-days} days late` : days === -1 ? "1 day late" : "Late";
  if (days <= 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  const parts = kinWhenParts(due, zone);
  if (days < 7) return `Due ${WEEKDAYS[parts.weekday] ?? parts.weekday}`;
  return `Due ${parts.day} ${MONTHS[parts.month - 1]}`;
}

export const makeKinFirstHandlers = (reads: KinFirstReads) => ({
  "kin.first.chats": (_input: Record<string, never>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const orgs = yield* reads.orgs({});
        const orgId = orgs.me[0]?.orgId;
        const leads =
          orgId === undefined
            ? null
            : yield* reads.leads({ orgId }).pipe(Effect.orElseSucceed(() => null));
        let chats: ReadonlyArray<KinChatSummary> = [];
        let waiting: ReadonlyArray<KinWaitingItem> = [];
        return reads.chats({ acceptPreview: true, acceptWaitsFor: true }).pipe(
          Stream.mapEffect((event) => {
            if (event._tag === "snapshot") {
              chats = event.chats;
              waiting = event.waiting;
            } else if (event._tag === "chat") {
              chats = [...chats.filter((c) => c.chatId !== event.chat.chatId), event.chat];
            } else {
              waiting = [
                ...waiting.filter((w) => w.waitingId !== event.item.waitingId),
                event.item,
              ];
            }
            const [shownChats, shownWaiting] = [chats, waiting];
            return Clock.currentTimeMillis.pipe(
              Effect.map((now) => kinFirstChats(shownChats, shownWaiting, orgs, leads, now)),
            );
          }),
        );
      }),
    ),
  "kin.first.tasks": Effect.fn("KinFirstScreen.tasks")(function* (input: {
    readonly orgId: KinOrgId;
  }) {
    const [orgs, list, people, zone] = yield* Effect.all(
      [
        reads.orgs({}),
        reads.work({
          orgId: input.orgId,
          open: true,
          limit: 50,
          acceptCompactRows: true,
          byMove: true,
        }),
        reads.people({ orgId: input.orgId }),
        reads.timeZone({ orgId: input.orgId }),
      ],
      { concurrency: "unbounded" },
    );
    const me = orgs.me.find((one) => one.orgId === input.orgId)?.personId ?? null;
    const names = new Map<string, string>([
      ...people.people.map((person) => [person.personId, person.displayName] as const),
      ...orgs.orgs.flatMap((org) =>
        org.agents.map((agent) => [agent.agentId, agent.displayName] as const),
      ),
    ]);
    const moves = new Map((list.moves ?? []).map((move) => [move.key, move]));
    const now = yield* Clock.currentTimeMillis;
    const rows = (list.rows ?? []).flatMap((row): ReadonlyArray<KinFirstTask> => {
      const move = moves.get(row.key);
      if (move === undefined) return [];
      const ownerId =
        row.owner === null
          ? null
          : row.owner._tag === "person"
            ? row.owner.personId
            : row.owner.agentId;
      const rest = [row.project?.title, row.party?.title].filter(
        (part): part is string => part !== undefined,
      );
      return [
        {
          key: row.key,
          title: row.title,
          place: move.under ?? move.group,
          ...(row.dueAt === undefined || row.dueAt === null
            ? {}
            : { due: kinFirstDue(row.dueAt, row.late === true, zone.timeZone, now) }),
          ...(row.late === true ? { late: true as const } : {}),
          ...(ownerId === null || ownerId === me || !names.has(ownerId)
            ? {}
            : { holder: names.get(ownerId)! }),
          ...(rest.length === 0 ? {} : { rest: rest.join(" · ") }),
        },
      ];
    });
    const counts = list.counts;
    const access = people.people.find((person) => person.personId === me)?.access;
    return {
      rows,
      counts: {
        needsYou: counts?.needsYou ?? 0,
        waiting: counts?.waiting ?? 0,
        noDate: counts?.noDate ?? 0,
        comingUp: counts?.comingUp ?? 0,
        rest: counts?.rest ?? 0,
        doneRecently: counts?.doneRecently ?? 0,
        team: list.total ?? rows.length,
      },
      ownerLevel: kinOwnerLevel(access),
    } satisfies KinFirstTasks;
  }),
});

interface KinBaseHandlers {
  readonly "kin.orgs.list": (input: Record<string, never>) => unknown;
  readonly "kin.leads.list": (input: { readonly orgId: KinOrgId }) => unknown;
  readonly "kin.chats.subscribe": (input: {
    readonly acceptPreview: true;
    readonly acceptWaitsFor: true;
  }) => unknown;
  readonly "kin.work.list": (input: never) => unknown;
  readonly "kin.people.list": (input: { readonly orgId: KinOrgId }) => unknown;
  readonly "kin.triggers.getTimeZone": (input: { readonly orgId: KinOrgId }) => unknown;
}

/** The app's own reads, as the first screen calls them; the RPC layer has already let this caller in. */
export const kinFirstReads = (base: KinBaseHandlers): KinFirstReads => ({
  orgs: base["kin.orgs.list"] as KinFirstReads["orgs"],
  leads: base["kin.leads.list"] as KinFirstReads["leads"],
  chats: base["kin.chats.subscribe"] as KinFirstReads["chats"],
  work: base["kin.work.list"] as unknown as KinFirstReads["work"],
  people: base["kin.people.list"] as KinFirstReads["people"],
  timeZone: base["kin.triggers.getTimeZone"] as KinFirstReads["timeZone"],
});
