import { KinChatError } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { AcceptedUnadvertisedArguments } from "../../mcp/advertisedJsonSchema.ts";
import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { peopleBehind } from "../lead/Audience.ts";
import { resolveLead } from "../lead/LeadMemory.ts";
import { accessOf } from "../people/KinAccess.ts";
import { ledProjects } from "../work/teamView.ts";
import { KIN_PLACES } from "./places.ts";

type Role = keyof (typeof KIN_PLACES)[number]["roles"];

const RECORD_STEPS: Readonly<Record<string, string>> = {
  chat: "a chat",
  "?client": "a client",
  "?task": "a task",
  "?list": "a list",
  "?doc": "a doc",
  "?folder": "a folder",
  "?file": "a file",
  "?project": "a project",
};

export const placeWords = (steps: ReadonlyArray<string>) =>
  (steps[0] === "home" ? (steps.length === 1 ? ["chats"] : steps.slice(1)) : steps)
    .map((step) => {
      const label = /^(?:section|dialog|sheet|menu|button|card):(.+)$/.exec(step)?.[1];
      return (
        label ??
        RECORD_STEPS[step] ??
        step
          .replace(/^\?/, "")
          .replace(/[-/]/g, " ")
          .replace(/\b\w/g, (c) => c.toUpperCase())
      );
    })
    .join(" › ");

const SYNONYMS: Readonly<Record<string, string>> = {
  email: "mailbox",
  gmail: "mailbox",
  outlook: "mailbox",
  mail: "mailbox",
  person: "teammate",
  someone: "teammate",
  change: "set",
  edit: "set",
  update: "set",
  make: "add",
  create: "add",
  new: "add",
  delete: "remove",
  pair: "link",
  stripe: "service",
};
const FILLERS = new Set([
  "a",
  "an",
  "the",
  "my",
  "our",
  "your",
  "their",
  "its",
  "all",
  "of",
  "to",
  "for",
  "in",
  "at",
  "with",
  "and",
  "or",
  "please",
  "where",
  "how",
  "do",
  "does",
  "can",
  "could",
  "would",
  "should",
  "i",
  "we",
  "me",
  "us",
  "is",
  "are",
  "this",
  "that",
  "these",
  "those",
  "want",
  "need",
  "find",
  "go",
  "get",
  "it",
  "them",
]);
const ACTIONS = new Set([
  "add",
  "invite",
  "link",
  "restore",
  "unarchive",
  "bring",
  "pause",
  "set",
  "archive",
  "remove",
]);

const singularize = (word: string) => {
  if (word.length >= 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|x|z|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.length >= 4 && !/[su]s$/.test(word) && word.endsWith("s")) return word.slice(0, -1);
  return word;
};

const wordsOf = (text: string) => {
  const words = (
    text
      .trim()
      .toLowerCase()
      .replace(/\bget rid of\b/g, "remove")
      .replace(/\b(?:switch|turn) off\b/g, "pause")
      .replace(/\b(?:switch|turn)\s+(.+?)\s+off\b/g, "pause $1")
      .replace(/\b(?:switch|turn) on\b/g, "enable")
      .replace(/\b(?:switch|turn)\s+(.+?)\s+on\b/g, "enable $1")
      .replace(/\bcheck-ins?\b/g, "checkin")
      .replace(/\bback\s+up\b/g, "backup")
      .replace(/['’]s\b/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
    .filter((word) => !FILLERS.has(word))
    .map(singularize)
    .map((word) => (Object.hasOwn(SYNONYMS, word) ? SYNONYMS[word]! : word));
  return words.filter((word, index) => word !== words[index - 1]);
};

const placeIntentKey = (text: string) => [...new Set(wordsOf(text))].toSorted().join(" ");

const phraseKeysOf = (place: {
  readonly name: string;
  readonly synonyms?: ReadonlyArray<string>;
}) => {
  const keys = new Set<string>();
  for (const phrase of [place.name, ...(place.synonyms ?? [])]) {
    const key = placeIntentKey(phrase);
    if (key !== "") keys.add(key);
  }
  const comma = place.name.indexOf(",");
  if (comma > 0) {
    const lead = [...new Set(wordsOf(place.name.slice(0, comma)))];
    if (lead.length >= 2) keys.add(lead.toSorted().join(" "));
  }
  return keys;
};

export function matchPlaceEntries<
  T extends { readonly name: string; readonly synonyms?: ReadonlyArray<string> },
>(about: string, places: ReadonlyArray<T>): T[] {
  const key = placeIntentKey(about);
  if (key === "") return [];
  return places.filter((place) => phraseKeysOf(place).has(key));
}

const Match = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  say: Schema.String,
  phone: Schema.optional(Schema.String),
  reach: Schema.Literals(["yes", "owner"]),
  note: Schema.optional(Schema.String),
});
const PlaceResult = Schema.Struct({
  matches: Schema.Array(Match).check(Schema.isMaxLength(3)),
  note: Schema.optional(Schema.String),
});

const NO_PLACE = {
  matches: [],
  note: "Avalon Flow's map has no place for that. A Confirm card has its own Cancel; a card that asks someone has its own Dismiss. For anything else, say you don't know where it is in Avalon Flow; don't guess a path.",
} as const;
const CARD_BUTTON = {
  matches: [],
  note: "Avalon Flow's map has no place for that. If it is a button on a card, that card's own buttons do it. Don't guess a path.",
} as const;

const CANDIDATES_NOTE =
  "Candidates from Avalon Flow's map. Use one only when its name is what the person asked for. If none is, say you don't know where that is in Avalon Flow and do not name these.";
const GENERIC_PATHS = new Set(["", "Chats", ...Object.values(RECORD_STEPS)]);

type Place = (typeof KIN_PLACES)[number];

const placesByIntent = new Map<string, Place[]>();
for (const place of KIN_PLACES) {
  for (const intent of phraseKeysOf(place)) {
    const existing = placesByIntent.get(intent);
    if (existing === undefined) placesByIntent.set(intent, [place]);
    else existing.push(place);
  }
}

const opensForm = (action: string | undefined) =>
  action === "add" || action === "invite" || action === "link";

const restoring = (action?: string) =>
  action === "restore" || action === "unarchive" || action === "bring";

function sayPlace(place: Place, action: string | undefined) {
  if (place.id === "bottom-bar")
    return `${placeWords(place.web)} › … beside the Space › Pin, Unpin, Move up or Move down`;
  const adding = opensForm(action);
  const last = place.web.at(-1);
  const steps =
    place.form && !adding && last !== undefined && /^(?:dialog|sheet):/.test(last)
      ? place.web.slice(0, -1)
      : place.web;
  const path = placeWords(steps);
  if (place.id === "space-archive")
    return (
      path +
      (restoring(action)
        ? " › Archived › the Space › Restore space"
        : " › the Space › Archive space") +
      " (under Team layout for a team Space, for owners and co-owners)"
    );
  if (place.id !== "check-ins" || adding) return path;
  if (action === "pause") return `${path}. Use the check-in's Turn off switch.`;
  if (action === "set") return `${path}. Open the check-in to edit it; its switch is Turn off.`;
  return path;
}

function phonePlace(place: Place, action: string | undefined) {
  if (place.id === "space-workflows")
    return "On the phone, open All spaces › the Space › Workflows.";
  if (place.id === "space-archive")
    return (
      "On the phone, open All spaces" +
      (restoring(action) ? " › Archived" : "") +
      " › the Space › More."
    );
  if (place.id === "linked-devices")
    return `On the phone: Settings › This phone › Your devices${opensForm(action) ? " › Link a device" : ""}.`;
  if (place.id === "bottom-bar") return "On the phone, open Settings › Bottom bar.";
  if (place.web[0] === "settings" && place.id !== "owner-linked-devices")
    return "On the phone, Settings is the gear on Chats.";
}

export function findPlaces(about: string, role: Role): typeof PlaceResult.Type {
  if (
    /\bdismiss(?:ed|ing)?\b/i.test(about) ||
    (/\b(?:cards?|buttons?)\b/i.test(about) &&
      /\b(?:cancel(?:l?ed|l?ing)?|confirm(?:ed|ing)?|approv(?:e|ed|ing))\b/i.test(about))
  )
    return CARD_BUTTON;
  const words = wordsOf(about);
  const intent = [...new Set(words)].toSorted().join(" ");
  const action = words.find((word) => ACTIONS.has(word));
  const candidates = (intent === "" ? [] : (placesByIntent.get(intent) ?? [])).flatMap((place) => {
    const ownerOnly = place.roles[role] === "none";
    const reach = ownerOnly ? place.roles.owner : place.roles[role];
    if (reach !== "both" && reach !== "web") return [];
    const say = sayPlace(place, action);
    return GENERIC_PATHS.has(say) ? [] : [{ place, ownerOnly, say }];
  });
  const own = candidates.some(({ ownerOnly }) => !ownerOnly);
  const matches = candidates
    .filter(({ ownerOnly }) => !own || !ownerOnly)
    .slice(0, 3)
    .map(({ place, ownerOnly, say }) => {
      const phone = phonePlace(place, action);
      return {
        id: place.id,
        name: place.name,
        say,
        ...(phone === undefined ? {} : { phone }),
        reach: ownerOnly ? ("owner" as const) : ("yes" as const),
        ...(ownerOnly
          ? {
              note:
                place.roles.co_owner === "none"
                  ? "The owner does this."
                  : "The owner or a co-owner does this.",
            }
          : {}),
      };
    });
  return matches.length > 0 ? { matches, note: CANDIDATES_NOTE } : NO_PLACE;
}

const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const { thread } = Context.getOrUndefined(fiber.context, McpInvocationContext) ?? {};
  return (
    thread !== undefined &&
    thread.subagent !== true &&
    Context.getOrUndefined(fiber.context, KinIdentity)?.isLeadThread(thread.threadId) === true
  );
});

const PlaceText = Schema.String.check(Schema.isMaxLength(80));
export const PlaceInput = Schema.Struct({
  about: Schema.optional(PlaceText).annotate({
    description: "What the person wants to find or do, in their own words.",
  }),
  query: Schema.optional(PlaceText),
});

export function placeQueryText(input: typeof PlaceInput.Type): string | undefined {
  const text = input.about?.trim() ? input.about : input.query;
  return text?.trim() ? text : undefined;
}

export const KinPlaceToolkit = Toolkit.make(
  Tool.make("kin_place", {
    description:
      "Where something lives in Avalon Flow, for a person to do it themselves: the place on web and phone for what they asked, as Avalon Flow's own map gives it. Only for what no tool of yours does. about: their words.",
    parameters: PlaceInput,
    success: PlaceResult,
    failure: KinChatError,
    failureMode: "return",
    dependencies: [McpInvocationContext, KinIdentity, SqlClient.SqlClient],
  })
    .annotate(McpSchema.EnabledWhen, enabled)
    .annotate(AcceptedUnadvertisedArguments, ["query"]),
);

const isKinChatError = Schema.is(KinChatError);

export const handlers = McpToolAccess.toLayer(KinPlaceToolkit, {
  kin_place: McpToolAccess.reads(
    Effect.fn("KinPlace.find")(
      function* (input) {
        const about = placeQueryText(input);
        if (about === undefined)
          return yield* new KinChatError({
            reason: "invalid_state",
            message: "Pass what the person asked about in about.",
          });
        const lead = yield* resolveLead(yield* McpInvocationContext);
        const people = yield* peopleBehind(lead);
        const audience = people && (people.askers.size > 0 ? people.askers : people.readers);
        const [person] = audience?.size === 1 ? audience : [];
        if (person === undefined) return findPlaces(about, "member");
        const access = yield* accessOf(lead.orgId, person);
        const role =
          access === "member" && (yield* ledProjects(lead.orgId, person)).length > 0
            ? "lead"
            : (access ?? "member");
        return findPlaces(about, role);
      },
      Effect.mapError((error) =>
        isKinChatError(error)
          ? error
          : new KinChatError({
              reason: "unavailable",
              message: "Avalon Flow's map is unavailable right now.",
            }),
      ),
    ),
  ),
});
