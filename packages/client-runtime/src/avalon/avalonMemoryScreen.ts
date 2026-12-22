// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { avalonNow } from "./avalonNow.ts";
import { avalonFailureText } from "./avalonAnswers.ts";
import { avalonMidSentence, avalonWorkName } from "./avalonWork.ts";
import {
  AVALON_MEMORY_CONFIRM_MAX,
  AvalonChatError,
  type AvalonMemoryConfirmSuggestionsInput,
  type AvalonMemoryConfirmSuggestionsResult,
  type AvalonMemoryForgetInput,
  type AvalonMemoryForgetResult,
  type AvalonMemoryItemId,
  type AvalonMemoryListItem,
  type AvalonMemoryListResult,
  type AvalonMemorySetTeamMemoryInput,
  type AvalonMemorySetTeamMemoryResult,
  type AvalonMemorySetVisibilityInput,
  type AvalonMemorySetVisibilityResult,
  type AvalonMemoryVisibility,
  type AvalonOrgId,
  AvalonAgentId,
  AvalonPersonId,
  avalonWhenFormat,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";

export const AVALON_MEMORY_TITLE = "Memory";
export const AVALON_MEMORY_SEARCH_PLACEHOLDER = "Search what they remember";
export const AVALON_MEMORY_LOAD_FAILED = "Couldn't load what your agents remember.";
export const AVALON_MEMORY_EMPTY = {
  title: "Nothing remembered yet",
  detail: "What your agents learn while working with you shows up here.",
};
const AVALON_MEMORY_CHANGE_FAILED = "Couldn't change that.";
const isAvalonChatError = Schema.is(AvalonChatError);
/** Why a tap didn't go through; the host's own words only where it wrote them for the owner. */
const problemOf = (cause: unknown) =>
  isAvalonChatError(cause) && cause.reason === "not_found"
    ? "Your agents no longer remember that, so nothing changed."
    : avalonFailureText(cause, AVALON_MEMORY_CHANGE_FAILED);
/** Forgetting goes on one tap: Forgotten brings it back. */
const AVALON_MEMORY_FORGET = {
  action: "Forget",
};
export const AVALON_MEMORY_FORGOTTEN = {
  title: "Forgotten",
  count: (n: number) => (n === 0 ? "None" : String(n)),
  restore: "Restore",
  failed: "Couldn't bring that back.",
};
/** The owner's switch for whether agents use team memory in chats with teammates. */
export const AVALON_MEMORY_TEAM_SWITCH = {
  label: "Use team memory in teammates' chats",
  // Names the action, not the section, which shows only once something is in it.
  on: "Agents use only what you let the team know. The rest stays with you.",
  off: "On, agents can use what you let the team know when they work with teammates.",
  /** The team's group while the switch is off. */
  offHint: "Teammates' chats don't use these until team memory is on.",
  failed: "Couldn't change team memory.",
};
const SHARE = "Let the team know";
const KEEP = "Keep to myself";
/** A list this short is skimmed faster than it is searched. */
const SEARCH_FROM = 9;
/** Non-suggested sections start compact at this many items until the person expands them. */
export const AVALON_MEMORY_SECTION_PREVIEW_COUNT = 5;

const SECTIONS: ReadonlyArray<{
  readonly state: AvalonMemoryVisibility;
  readonly title: string;
  readonly hint: string;
}> = [
  {
    state: "suggested",
    title: "Waiting for your yes",
    hint: "Your agents think the team could know these. Until you say yes, only you can.",
  },
  {
    state: "team",
    title: "The team can know",
    hint: "Your agents can use these when they work with teammates.",
  },
  {
    state: "only_owner",
    title: "Only you",
    hint: "Your agents use these only when they work with you.",
  },
];

/** The names behind the handles and ids the host says an item came from. */
export interface AvalonMemoryNames {
  readonly people: ReadonlyArray<{ readonly handle: string; readonly displayName: string }>;
  readonly agents: ReadonlyArray<{ readonly agentId: string; readonly name: string }>;
}
const NO_NAMES: AvalonMemoryNames = { people: [], agents: [] };

/** Where an item came from: a person's words, an agent's own conclusion, or outside the chats. */
export interface AvalonMemoryOriginView {
  readonly kind: "said" | "worked_out" | "outside";
  /** "You said, 9 Nov" */
  readonly line: string;
  /** The person's exact words, when the owner can still open the message. */
  readonly quote: string | null;
  /** The chat and message the line opens, only while the owner can open that message now. */
  readonly opens: NonNullable<NonNullable<AvalonMemoryListItem["provenance"]>["message"]> | null;
}

const dayFormat = avalonWhenFormat("date");
const dayYearFormat = avalonWhenFormat("dateYear");
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "9 Nov", with the year once it isn't this one; nothing for a time that doesn't parse. */
const dayOf = (iso: string, now: Date) => {
  // A bare date is that calendar day wherever the owner is, not midnight UTC.
  const [, year, month, day] = DATE_ONLY.exec(iso) ?? [];
  const at =
    year === undefined ? new Date(iso) : new Date(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(at.getTime())) return null;
  return (at.getFullYear() === now.getFullYear() ? dayFormat : dayYearFormat).format(at);
};

interface NameLookup {
  readonly people: ReadonlyMap<string, string>;
  readonly agents: ReadonlyMap<string, string>;
}

/** Null from a host that doesn't say where items came from: the row reads as it always did. */
function originOf(
  item: AvalonMemoryListItem,
  names: NameLookup,
  now: Date,
): AvalonMemoryOriginView | null {
  const from = item.provenance;
  if (from === undefined) return null;
  const quote = from.quote?.trim() || null;
  const opens = from.message ?? null;
  const said = quote === null || from.saidAt === null ? null : dayOf(from.saidAt, now);
  const saved = dayOf(from.recordedAt, now);
  if (from.trust === "agent") {
    const agent = avalonMidSentence(
      avalonWorkName({ _tag: "agent", agentId: AvalonAgentId.make(from.saidBy) }, names),
    );
    const day = said ?? saved;
    return {
      kind: "worked_out",
      line: `Worked out by ${agent}${day === null ? "" : `, ${day}`}`,
      quote,
      opens,
    };
  }
  const savedOn = saved === null ? "" : `, saved ${saved}`;
  if (from.trust === "external")
    return { kind: "outside", line: `From outside your chats${savedOn}`, quote, opens };
  const place = item.from === null ? "" : ` in ${item.from.chatName}`;
  const who =
    from.trust === "owner"
      ? null
      : avalonMidSentence(
          avalonWorkName(
            { _tag: "person", personId: AvalonPersonId.make(from.saidBy) },
            {
              people:
                item.from === null
                  ? names.people
                  : new Map([[from.saidBy, item.from.name], ...names.people]),
            },
          ),
        );
  // Without their words on screen, only the day it was saved is known.
  return {
    kind: "said",
    line:
      quote === null
        ? `From ${who ?? "you"}${place}${savedOn}`
        : `${who === null ? "You" : capitalised(who)} said${place}${said === null ? "" : `, ${said}`}`,
    quote,
    opens,
  };
}
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How an item reads after a tap: who may know it, or gone from the list. */
type AvalonMemoryItemState = AvalonMemoryVisibility | "forgotten";

/** The owner's taps over the list they were made on, until the host's own list says the same. */
export interface AvalonMemoryEdits {
  /** Taps the host hasn't answered yet: how each item reads meanwhile. */
  readonly pending: ReadonlyMap<string, AvalonMemoryItemState>;
  /** The host's answers, kept only while `settledOver` is still the list on screen. */
  readonly settled: ReadonlyMap<string, AvalonMemoryItemState>;
  readonly settledOver: AvalonMemoryListResult | null;
  /** The last tap that didn't go through, in words for the owner. */
  readonly problem: string | null;
  /** The switch as last flipped, shown until a list read after the host's answer says so. */
  readonly teamMemory: {
    readonly on: boolean;
    readonly over: AvalonMemoryListResult | null;
  } | null;
}

export const AVALON_MEMORY_NO_EDITS: AvalonMemoryEdits = {
  pending: new Map(),
  settled: new Map(),
  settledOver: null,
  problem: null,
  teamMemory: null,
};

/** The switch for this list: null from an older host that doesn't say. */
export interface AvalonTeamMemoryView {
  readonly on: boolean;
  readonly label: string;
  readonly detail: string;
  readonly busy: boolean;
}

export function avalonTeamMemoryView(
  list: AvalonMemoryListResult,
  edits: AvalonMemoryEdits,
): AvalonTeamMemoryView | null {
  if (list.teamMemory === undefined) return null;
  const flipped = edits.teamMemory;
  const on =
    flipped !== null && (flipped.over === null || flipped.over === list)
      ? flipped.on
      : list.teamMemory;
  return {
    on,
    label: AVALON_MEMORY_TEAM_SWITCH.label,
    detail: on ? AVALON_MEMORY_TEAM_SWITCH.on : AVALON_MEMORY_TEAM_SWITCH.off,
    busy: flipped !== null && flipped.over === null,
  };
}

const without = <V>(map: ReadonlyMap<string, V>, ids: ReadonlyArray<string>) => {
  const next = new Map(map);
  for (const id of ids) next.delete(id);
  return next;
};

export function avalonMemoryStarted(
  edits: AvalonMemoryEdits,
  itemIds: ReadonlyArray<string>,
  to: AvalonMemoryItemState,
): AvalonMemoryEdits {
  const pending = new Map(edits.pending);
  for (const id of itemIds) pending.set(id, to);
  return { ...edits, pending, problem: null };
}

/** The host answered: its word replaces the tap's, and an item it left alone falls back. */
function avalonMemorySettled(
  edits: AvalonMemoryEdits,
  list: AvalonMemoryListResult,
  itemIds: ReadonlyArray<string>,
  answered: ReadonlyArray<{ readonly itemId: string; readonly visibility: AvalonMemoryItemState }>,
): AvalonMemoryEdits {
  const settled = new Map(edits.settledOver === list ? edits.settled : []);
  for (const item of answered) settled.set(item.itemId, item.visibility);
  return { ...edits, pending: without(edits.pending, itemIds), settled, settledOver: list };
}

function avalonMemoryFailed(
  edits: AvalonMemoryEdits,
  itemIds: ReadonlyArray<string>,
  problem: string,
): AvalonMemoryEdits {
  return { ...edits, pending: without(edits.pending, itemIds), problem };
}

const shownAs = (
  item: AvalonMemoryListItem,
  list: AvalonMemoryListResult,
  edits: AvalonMemoryEdits,
) =>
  edits.pending.get(item.itemId) ??
  (edits.settledOver === list ? edits.settled.get(item.itemId) : undefined) ??
  item.visibility;

export interface AvalonMemoryItemView {
  readonly itemId: AvalonMemoryItemId;
  readonly title: string;
  readonly preview: string | null;
  /** "Priya said this in Launch room", for something a teammate said. Null once `origin` says it. */
  readonly from: string | null;
  readonly origin: AvalonMemoryOriginView | null;
  /** Rendered source when saved after reading outside text; null otherwise. */
  readonly afterReading: string | null;
  readonly state: AvalonMemoryVisibility;
  /** A tap on it is on its way to the host. */
  readonly busy: boolean;
  readonly forget: { readonly label: string; readonly accessibilityLabel: string };
  /** What a tap can make of it, the yes first. */
  readonly actions: ReadonlyArray<{
    readonly to: "team" | "only_owner";
    readonly label: string;
    readonly accessibilityLabel: string;
  }>;
}

export type AvalonMemoryRow =
  | {
      readonly type: "section";
      readonly key: string;
      readonly state: AvalonMemoryVisibility;
      readonly title: string;
      readonly hint: string;
      readonly count: number;
    }
  | { readonly type: "item"; readonly key: string; readonly item: AvalonMemoryItemView };

export type AvalonMemoryCompactRow =
  | AvalonMemoryRow
  | {
      readonly type: "more";
      readonly key: string;
      readonly state: AvalonMemoryVisibility;
      readonly remaining: number;
      readonly total: number;
    };

/**
 * Compacts flat memory rows so long lists don't become a wall of text: "Waiting for your yes"
 * always shows every item, while other sections cap at `AVALON_MEMORY_SECTION_PREVIEW_COUNT` until
 * expanded or searched, and collapsed sections hide their items behind their heading.
 */
export function avalonMemoryCompactRows(
  rows: ReadonlyArray<AvalonMemoryRow>,
  options: {
    readonly collapsed: ReadonlySet<AvalonMemoryVisibility>;
    readonly expandedAll: ReadonlySet<AvalonMemoryVisibility>;
    readonly searching: boolean;
    readonly previewCount?: number;
  },
): ReadonlyArray<AvalonMemoryCompactRow> {
  const limit = options.previewCount ?? AVALON_MEMORY_SECTION_PREVIEW_COUNT;
  const out: Array<AvalonMemoryCompactRow> = [];
  let sectionState: AvalonMemoryVisibility | null = null;
  let sectionTotal = 0;
  let sectionShown = 0;
  const flushMore = () => {
    if (
      sectionState !== null &&
      sectionState !== "suggested" &&
      !options.searching &&
      !options.collapsed.has(sectionState) &&
      !options.expandedAll.has(sectionState) &&
      sectionTotal > limit
    ) {
      out.push({
        type: "more",
        key: `more:${sectionState}`,
        state: sectionState,
        remaining: sectionTotal - sectionShown,
        total: sectionTotal,
      });
    }
  };
  for (const row of rows) {
    if (row.type === "section") {
      flushMore();
      sectionState = row.state;
      sectionTotal = row.count;
      sectionShown = 0;
      out.push(row);
      continue;
    }
    if (sectionState !== null && sectionState !== "suggested" && !options.searching) {
      if (options.collapsed.has(sectionState)) continue;
      if (!options.expandedAll.has(sectionState) && sectionShown >= limit) continue;
    }
    sectionShown += 1;
    out.push(row);
  }
  flushMore();
  return out;
}

export interface AvalonMemoryConfirmAll {
  readonly label: string;
  readonly itemIds: ReadonlyArray<AvalonMemoryItemId>;
  readonly requests: ReadonlyArray<AvalonMemoryConfirmRequest>;
}

export interface AvalonMemoryView {
  /** Section headings and items in one flat list, so a long memory can be virtualised. */
  readonly rows: ReadonlyArray<AvalonMemoryRow>;
  /** Items still remembered: one being forgotten is already gone. */
  readonly total: number;
  readonly searchable: boolean;
  /** Set when a search leaves nothing: "Nothing matches “pricing”." */
  readonly noMatch: string | null;
  /** One tap for every suggestion on screen; null when fewer than two wait. */
  readonly confirmAll: AvalonMemoryConfirmAll | null;
}

type AvalonMemoryConfirmRequest = Omit<AvalonMemoryConfirmSuggestionsInput, "orgId">;

const actionsFor = (item: AvalonMemoryListItem, state: AvalonMemoryVisibility) => {
  const share = {
    to: "team" as const,
    label: SHARE,
    accessibilityLabel: `${SHARE}: ${item.title}`,
  };
  const keep = {
    to: "only_owner" as const,
    label: KEEP,
    accessibilityLabel: `${KEEP}: ${item.title}`,
  };
  return state === "suggested" ? [share, keep] : state === "team" ? [keep] : [share];
};

const matches = (
  item: AvalonMemoryListItem,
  origin: AvalonMemoryOriginView | null,
  words: ReadonlyArray<string>,
) => {
  const text = [
    item.title,
    item.preview ?? "",
    item.from?.name ?? "",
    item.from?.chatName ?? "",
    origin?.line ?? "",
    origin?.quote ?? "",
    item.afterReading ?? "",
  ]
    .join("\n")
    .toLowerCase();
  return words.every((word) => text.includes(word));
};

/**
 * Yes to the suggestions on screen: each named with the version the owner was shown, so the host
 * confirms only those words, and nothing that arrived since.
 */
function confirmRequests(
  list: AvalonMemoryListResult,
  shown: ReadonlyArray<AvalonMemoryItemId>,
): ReadonlyArray<AvalonMemoryConfirmRequest> {
  const versionOf = new Map(
    list.items
      .filter((item) => item.visibility === "suggested")
      .map((item) => [item.itemId, item.version]),
  );
  const requests = [];
  for (let start = 0; start < shown.length; start += AVALON_MEMORY_CONFIRM_MAX) {
    const itemIds = shown.slice(start, start + AVALON_MEMORY_CONFIRM_MAX);
    const versions: Record<string, string> = {};
    for (const itemId of itemIds) {
      const version = versionOf.get(itemId);
      if (version !== undefined) versions[itemId] = version;
    }
    requests.push({ itemIds, versions });
  }
  return requests;
}

export function avalonMemoryView(
  list: AvalonMemoryListResult,
  edits: AvalonMemoryEdits,
  search: string,
  names: AvalonMemoryNames = NO_NAMES,
  now: Date = avalonNow(),
): AvalonMemoryView {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const lookup: NameLookup = {
    people: new Map(names.people.map((person) => [person.handle, person.displayName])),
    agents: new Map(names.agents.map((agent) => [agent.agentId, agent.name])),
  };
  const items = list.items.flatMap((item) => {
    const state = shownAs(item, list, edits);
    return state === "forgotten" ? [] : [{ item, state, origin: originOf(item, lookup, now) }];
  });
  const found =
    words.length === 0 ? items : items.filter(({ item, origin }) => matches(item, origin, words));
  const rows: Array<AvalonMemoryRow> = [];
  const teamOff = avalonTeamMemoryView(list, edits)?.on === false;
  for (const section of SECTIONS) {
    const inSection = found.filter(({ state }) => state === section.state);
    if (inSection.length === 0) continue;
    rows.push({
      type: "section",
      key: `section:${section.state}`,
      ...section,
      // Kept here, the screen says what a teammate's turn really gets.
      hint: section.state === "team" && teamOff ? AVALON_MEMORY_TEAM_SWITCH.offHint : section.hint,
      count: inSection.length,
    });
    for (const { item, state, origin } of inSection) {
      const preview = (item.preview ?? "").trim();
      rows.push({
        type: "item",
        key: item.itemId,
        item: {
          itemId: item.itemId,
          title: item.title,
          preview: preview === "" || preview === item.title.trim() ? null : preview,
          from:
            item.from === null || origin?.kind === "said"
              ? null
              : `${item.from.name} said this in ${item.from.chatName}`,
          origin,
          afterReading: item.afterReading ?? null,
          state,
          busy: edits.pending.has(item.itemId),
          forget: {
            label: AVALON_MEMORY_FORGET.action,
            accessibilityLabel: `${AVALON_MEMORY_FORGET.action}: ${item.title}`,
          },
          actions: actionsFor(item, state),
        },
      });
    }
  }
  // A suggestion mid-tap is already going one way; "all" takes the ones still waiting.
  const waiting = found
    .filter(({ item, state }) => state === "suggested" && !edits.pending.has(item.itemId))
    .map(({ item }) => item.itemId);
  return {
    rows,
    total: items.length,
    searchable: items.length >= SEARCH_FROM || words.length > 0,
    noMatch: rows.length === 0 && words.length > 0 ? `Nothing matches “${search.trim()}”.` : null,
    // One suggestion has its own yes beside it.
    confirmAll:
      waiting.length < 2
        ? null
        : {
            label: `${SHARE} ${words.length > 0 ? "these" : "all"} ${waiting.length}`,
            itemIds: waiting,
            requests: confirmRequests(list, waiting),
          },
  };
}

/** How many suggestions wait for the owner's yes; 0 before the list is read. */
export const avalonMemoryWaitingCount = (list: AvalonMemoryListResult | null): number =>
  list?.items.filter((item) => item.visibility === "suggested").length ?? 0;

/** The second line of the way in, which is where the owner sees that suggestions wait. */
export function avalonMemoryEntrySummary(list: AvalonMemoryListResult | null): string {
  const waiting = avalonMemoryWaitingCount(list);
  return waiting === 0
    ? "What your agents remember"
    : waiting === 1
      ? "1 thing is waiting for your yes"
      : `${waiting} things are waiting for your yes`;
}

type Sent<A> = Promise<AtomCommandResult<A, unknown>>;

/**
 * The owner's taps, shown at once and taken back if the host refuses. The list is read again only
 * when nothing is in flight, so a run of taps over a slow connection costs one read.
 */
export function createAvalonMemoryActions(options: {
  readonly orgId: AvalonOrgId;
  readonly setVisibility: (
    input: AvalonMemorySetVisibilityInput,
  ) => Sent<AvalonMemorySetVisibilityResult>;
  readonly confirmSuggestions: (
    input: AvalonMemoryConfirmSuggestionsInput,
  ) => Sent<AvalonMemoryConfirmSuggestionsResult>;
  readonly forget: (input: AvalonMemoryForgetInput) => Sent<AvalonMemoryForgetResult>;
  readonly setTeamMemory: (
    input: AvalonMemorySetTeamMemoryInput,
  ) => Sent<AvalonMemorySetTeamMemoryResult>;
  readonly update: (change: (edits: AvalonMemoryEdits) => AvalonMemoryEdits) => void;
  readonly refresh: () => void;
}) {
  const { orgId, update } = options;
  let inFlight = 0;
  const run = async (
    list: AvalonMemoryListResult,
    itemIds: ReadonlyArray<AvalonMemoryItemId>,
    to: AvalonMemoryItemState,
    send: () => Promise<
      | {
          readonly answered: ReadonlyArray<{
            readonly itemId: string;
            readonly visibility: AvalonMemoryItemState;
          }>;
        }
      | { readonly failed: unknown }
    >,
  ) => {
    inFlight += 1;
    update((edits) => avalonMemoryStarted(edits, itemIds, to));
    const outcome = await send();
    update((edits) =>
      "failed" in outcome
        ? avalonMemoryFailed(edits, itemIds, problemOf(outcome.failed))
        : avalonMemorySettled(edits, list, itemIds, outcome.answered),
    );
    inFlight -= 1;
    if (inFlight === 0) options.refresh();
  };
  return {
    /** One item, one way: the team can know it, or the owner keeps it. */
    change: (list: AvalonMemoryListResult, itemId: AvalonMemoryItemId, to: "team" | "only_owner") =>
      run(list, [itemId], to, async () => {
        // The host refuses a yes to words other than the ones the owner was shown.
        const version = list.items.find((item) => item.itemId === itemId)?.version;
        if (to === "team" && version === undefined) return { failed: undefined };
        const result = await options.setVisibility(
          to === "team" && version !== undefined
            ? { orgId, itemId, onlyOwner: false, version }
            : { orgId, itemId, onlyOwner: true },
        );
        return AsyncResult.isSuccess(result)
          ? { answered: [result.value.item] }
          : { failed: squashAtomCommandFailure(result) };
      }),
    /** Yes to every suggestion on screen. */
    confirmAll: (list: AvalonMemoryListResult, all: AvalonMemoryConfirmAll) =>
      run(list, all.itemIds, "team", async () => {
        const answered: Array<AvalonMemoryListItem> = [];
        for (const request of all.requests) {
          const result = await options.confirmSuggestions({ orgId, ...request });
          if (!AsyncResult.isSuccess(result)) return { failed: squashAtomCommandFailure(result) };
          answered.push(...result.value.items);
        }
        return { answered };
      }),
    /** Gone from the list at once; back, with the reason, if the host refuses. */
    forget: (list: AvalonMemoryListResult, itemId: AvalonMemoryItemId) =>
      run(list, [itemId], "forgotten", async () => {
        const result = await options.forget({ orgId, itemId });
        return AsyncResult.isSuccess(result)
          ? { answered: [{ itemId: result.value.itemId, visibility: "forgotten" as const }] }
          : { failed: squashAtomCommandFailure(result) };
      }),
    /** The owner's switch: shown flipped at once, back with the reason if the host refuses. */
    setTeamMemory: async (list: AvalonMemoryListResult, on: boolean) => {
      update((edits) => ({ ...edits, teamMemory: { on, over: null }, problem: null }));
      const result = await options.setTeamMemory({ orgId, on });
      update((edits) =>
        AsyncResult.isSuccess(result)
          ? { ...edits, teamMemory: { on: result.value.teamMemory, over: list } }
          : {
              ...edits,
              teamMemory: null,
              problem: avalonFailureText(
                squashAtomCommandFailure(result),
                AVALON_MEMORY_TEAM_SWITCH.failed,
              ),
            },
      );
      if (inFlight === 0) options.refresh();
    },
    dismissProblem: () => update((edits) => ({ ...edits, problem: null })),
  };
}

export type AvalonMemoryActions = ReturnType<typeof createAvalonMemoryActions>;

/** Settings → Memory on the web: one row per memory, each opening on its own. */
export const AVALON_MEMORY_SETTINGS = {
  purpose:
    "What your agents remember from working with you, and whether your teammates' chats use it.",
  teamRow: AVALON_MEMORY_TEAM_SWITCH.label,
  remembered: "Remembered",
  empty: "What your agents learn while working with you shows up here.",
  open: "Open memory",
  /** Who may know one memory, said on its own page. */
  whoKnows: (state: AvalonMemoryVisibility, teamOff: boolean) =>
    state === "suggested"
      ? `Your agents think the team could know this. Until you say yes, only you can. ${SHARE} moves it to team memory.`
      : state === "only_owner"
        ? `Your agents use this only when they work with you. ${SHARE} moves it from Only you to team memory.`
        : teamOff
          ? "The team can know this, once team memory is on for their chats."
          : "Your agents can use this when they work with teammates.",
} as const;

/** What the agents remember, for the owner, and the dead end for everyone else. */
export const AVALON_MEMORY_COPY = {
  loading: "Loading what your agents remember",
  ownerOnly: "Only owners can open this",
  ownerOnlyDetail: "What the agents remember is shown to the company's owner.",
} as const;
