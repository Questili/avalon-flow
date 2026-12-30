import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import { AcceptedUnadvertisedArguments } from "../../mcp/advertisedJsonSchema.ts";
import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { peopleBehind } from "../lead/Audience.ts";
import { resolveLead } from "../lead/LeadMemory.ts";
import { accessOf } from "../people/AvalonAccess.ts";
import { AVALON_PLACES } from "./places.ts";

type Role = keyof (typeof AVALON_PLACES)[number]["roles"];

const RECORD_STEPS: Readonly<Record<string, string>> = {
  chat: "a chat",
  "?doc": "a doc",
  "?folder": "a folder",
  "?file": "a file",
};

export const placeWords = (steps: ReadonlyArray<string>) =>
  (steps[0] === "home" && steps.length > 1 ? steps.slice(1) : steps)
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
const NEAR_SHOWN = 5;
const Near = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  say: Schema.String,
  phone: Schema.optional(Schema.String),
});
const PlaceResult = Schema.Union([
  Schema.Struct({
    matches: Schema.Array(Match).check(Schema.isMaxLength(3)),
    note: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    note: Schema.String,
    near: Schema.Array(Near).check(Schema.isMaxLength(NEAR_SHOWN)),
  }),
]);

const NO_PLACE = {
  matches: [],
  note: "Avalon Flow's map has no place for that. A Confirm card has its own No; a card that asks someone has its own Dismiss. For anything else, say you don't know where it is in Avalon Flow; don't guess a path.",
} as const;
const CARD_BUTTON = {
  matches: [],
  note: "Avalon Flow's map has no place for that. If it is a button on a card, that card's own buttons do it. Don't guess a path.",
} as const;

const NEAR_NOTE =
  "None of these is an exact match: they are places near those words on Avalon Flow's map. Use one only if it is plainly what the person wants; if none is, say you couldn't find that in Avalon Flow and don't name these.";

const CANDIDATES_NOTE =
  "Candidates from Avalon Flow's map. Use one only when its name is what the person asked for. If none is, say you don't know where that is in Avalon Flow and do not name these.";
const GENERIC_PATHS = new Set(["", "Chats", ...Object.values(RECORD_STEPS)]);

type Place = (typeof AVALON_PLACES)[number];

const placesByIntent = new Map<string, Place[]>();
for (const place of AVALON_PLACES) {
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

function sayPlace(place: Place, action: string | undefined, words?: ReadonlyArray<string>) {
  if (place.id === "recovery-code" && words?.includes("password"))
    return "Avalon Flow has no passwords. You get back in with a linked device or a recovery code under Settings › Devices & sign-in (teammates without a linked device ask the owner or a co-owner for a new link).";
  if (place.id === "home") return "On the phone, the bell at the top of any tab.";
  if (place.id === "bottom-bar")
    return `${placeWords(place.web)} › … beside the Space › Move up, Move down or Hide for me`;
  if (place.id === "agent-manage")
    return restoring(action)
      ? "Settings › Agents › the agent › Restore"
      : "the agent's chat › its name";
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
        ? " › Archived › the Space › Bring it back"
        : " › the Space › Manage › Archive it")
    );
  if (place.id !== "check-ins" || adding) return path;
  if (action === "pause") return `${path} › the check-in › Pause`;
  if (action === "set") return `${path} › the check-in › Edit`;
  return path;
}

function phonePlace(place: Place, action: string | undefined) {
  if (place.id === "space-archive")
    return restoring(action)
      ? "On the phone, open Settings › Spaces › Archived › the Space."
      : "On the phone, open the Space, then its menu.";
  if (place.id === "linked-devices")
    return `On the phone: Settings › This phone › Your devices${opensForm(action) ? " › Link a device" : ""}.`;
  if (place.id === "bottom-bar") return "On the phone, open Settings › Spaces.";
  if (place.web[0] === "settings" && place.id !== "owner-linked-devices")
    return "On the phone, Settings is the gear at the top of any tab.";
}

export function findPlaces(
  about: string,
  role: Role,
): Extract<typeof PlaceResult.Type, { readonly matches: unknown }> {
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
    const own = place.roles[role];
    const ownerOnly = own === "none";
    const reach = ownerOnly ? place.roles.owner : own;
    if (reach !== "both" && reach !== "web") return [];
    const say = sayPlace(place, action, words);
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

// Words in many place names or asks that say nothing about which place: the product's own name
// and glue words the exact match keeps but closeness shouldn't count.
const NEAR_IGNORED = new Set([
  "avalon",
  "flow",
  "avalon",
  "on",
  "off",
  "up",
  "out",
  "by",
  "from",
  "as",
  "about",
  "into",
  "over",
  "so",
  "if",
  "what",
  "which",
  "who",
  "whom",
  "when",
  "why",
  "there",
  "here",
  "just",
  "not",
  "no",
  "any",
  "some",
  "one",
  "each",
  "every",
  "keep",
  "show",
  "put",
  "stuff",
  "thing",
]);
// Everyday verbs and filler (incl. password, subscription: rarely Avalon Flow's own) rank but
// never make a near place; a common noun needs another word or a verb that destroys nothing. A
// place named for stopping, removing, retiring or signing out needs that verb and its object.
const NEAR_VERBS = new Set([
  ...ACTIONS,
  "call",
  "cancel",
  "connect",
  "enable",
  "export",
  "forget",
  "forgot",
  "log",
  "manage",
  "move",
  "open",
  "print",
  "read",
  "reset",
  "resume",
  "retire",
  "run",
  "save",
  "see",
  "send",
  "sign",
  "start",
  "stop",
  "turn",
  "use",
  "view",
]);
const NEAR_FILLER = new Set([
  "mode",
  "company",
  "account",
  "list",
  "setting",
  "page",
  "app",
  "own",
  "back",
  "password",
  "subscription",
]);
const NEAR_COMMON = new Set([
  "agent",
  "teammate",
  "team",
  "client",
  "task",
  "chat",
  "message",
  "file",
  "key",
  "card",
  "space",
  "deal",
  "project",
  "money",
  "owner",
  "time",
  "phone",
]);
const DESTRUCTIVE = new Set(["stop", "remove", "retire", "sign"]);

const nearWordsOf = (text: string) =>
  new Set(wordsOf(text).filter((word) => !NEAR_IGNORED.has(word)));
const phrasesOf = (place: { readonly name: string; readonly synonyms?: ReadonlyArray<string> }) =>
  [place.name, ...(place.synonyms ?? [])].map(nearWordsOf).filter((words) => words.size > 0);
const nearPhrases = AVALON_PLACES.map((place) => {
  const destructive = wordsOf(place.name).some((word) => DESTRUCTIVE.has(word));
  // A synonym that only pauses isn't held to the verb its place's name destroys with.
  const phrases = phrasesOf(place).map((words) => ({
    words,
    destructive: destructive && !words.has("pause"),
  }));
  return { place, phrases };
});

function nearScore(phrase: ReadonlySet<string>, asked: ReadonlySet<string>, destructive: boolean) {
  const shared = [...phrase].filter((word) => asked.has(word));
  const verbs = shared.filter((word) => NEAR_VERBS.has(word));
  const objects = shared.filter((word) => !NEAR_VERBS.has(word) && !NEAR_FILLER.has(word));
  const common = objects.filter((word) => NEAR_COMMON.has(word)).length;
  const telling = objects.length > common || common >= 2;
  const near = destructive
    ? telling && verbs.some((word) => DESTRUCTIVE.has(word))
    : telling || (common > 0 && verbs.some((word) => !DESTRUCTIVE.has(word)));
  return near
    ? { words: objects.length, actions: verbs.length, fit: shared.length / phrase.size }
    : undefined;
}

/**
 * With no exact match: the places this role opens that share a telling word with the ask, most
 * shared first (then shared verbs, then the closest-fitting phrase).
 */
function nearPlaces(about: string, role: Role) {
  const asked = nearWordsOf(about);
  const action = wordsOf(about).find((word) => ACTIONS.has(word));
  return nearPhrases
    .flatMap(({ place, phrases }, order) => {
      const reach = place.roles[role];
      if (reach !== "both" && reach !== "web") return [];
      let best = { words: 0, actions: 0, fit: 0 };
      for (const phrase of phrases) {
        const score = nearScore(phrase.words, asked, phrase.destructive);
        if (
          score !== undefined &&
          (score.words > best.words ||
            (score.words === best.words &&
              (score.actions > best.actions ||
                (score.actions === best.actions && score.fit > best.fit))))
        )
          best = score;
      }
      if (best.words === 0) return [];
      const say = sayPlace(place, action);
      return GENERIC_PATHS.has(say) ? [] : [{ place, say, order, ...best }];
    })
    .toSorted(
      (a, b) =>
        // A place whose whole phrase was said, verb and all, comes before one that shares more.
        Number(b.fit === 1 && b.actions > 0) - Number(a.fit === 1 && a.actions > 0) ||
        b.words - a.words ||
        b.actions - a.actions ||
        b.fit - a.fit ||
        a.order - b.order,
    )
    .slice(0, NEAR_SHOWN)
    .map(({ place, say }) => {
      const phone = phonePlace(place, action);
      return { id: place.id, name: place.name, say, ...(phone === undefined ? {} : { phone }) };
    });
}

/** What people ask about the app itself that no place answers: every word a question needs, and the truth. */
const ANSWERS = [
  {
    asks: [
      /\b(?:chats?|messages?|conversations?|write|type)\b/i,
      /\b(?:who|anyone|anybody|else|private|privacy|owners?)\b/i,
      /\b(?:reads?|sees?|opens?|private|privacy)\b/i,
    ],
    answer:
      "Nobody else can open a person's chat with an agent, an owner included. A group is read by its members, and a chat between two people by those two. Whoever runs Avalon Flow's computer holds its data.",
  },
  {
    asks: [
      /\b(?:data|information|telemetry|analytics)\b/i,
      /\b(?:where|goes?|stored?|kept|privacy|private|usage|collects?|shares?|telemetry|analytics)\b/i,
    ],
    answer:
      "Everything is kept on Avalon Flow's computer. What an agent works on also goes to the AI company it runs on, its web searches go out, and a connected service gets what is sent to it. Avalon Flow sends nobody usage data.",
  },
] as const;

/** The tool's answer: exact matches as `findPlaces` gives them, else the near places, else none. */
export function placeAnswer(about: string, role: Role): typeof PlaceResult.Type {
  const exact = findPlaces(about, role);
  if (exact !== NO_PLACE) return exact;
  const known = ANSWERS.find(({ asks }) => asks.every((one) => one.test(about)));
  if (known !== undefined) return { matches: [], note: known.answer };
  const near = nearPlaces(about, role);
  return near.length === 0 ? exact : { note: NEAR_NOTE, near };
}

const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const { thread } = Context.getOrUndefined(fiber.context, McpInvocationContext) ?? {};
  return (
    thread !== undefined &&
    thread.subagent !== true &&
    Context.getOrUndefined(fiber.context, AvalonIdentity)?.isLeadThread(thread.threadId) === true
  );
});

const PlaceText = Schema.String.check(Schema.isMaxLength(80));
const About = PlaceText.annotate({
  description: "Their own words (≤80 characters).",
});
export const PlaceInput = Schema.Struct({
  about: Schema.optional(About),
  query: Schema.optional(PlaceText),
});
// Discovery requires about; an older call that sends only query still decodes.
const advertised = Schema.toJsonSchemaDocument(
  Schema.Struct({ about: About, query: PlaceInput.fields.query }),
).schema;
const PlaceParameters = Schema.Any.check(
  Schema.makeFilter(() => undefined, { toJsonSchema: () => advertised }),
).pipe(Schema.decodeTo(PlaceInput));

export function placeQueryText(input: typeof PlaceInput.Type): string | undefined {
  const text = input.about?.trim() ? input.about : input.query;
  return text?.trim() ? text : undefined;
}

export const AvalonPlaceToolkit = Toolkit.make(
  Tool.make("avalon_place", {
    description:
      "Where something lives in Avalon Flow, for a person to do it themselves (settings, export, download, backup, where is…), who can read a chat, and where data goes. Ask here before saying something cannot be done here. Only for what no tool of yours does. A near list is not an answer: if none fits, say you couldn't find it.",
    parameters: PlaceParameters,
    success: PlaceResult,
    failure: AvalonChatError,
    failureMode: "return",
    dependencies: [McpInvocationContext, AvalonIdentity, SqlClient.SqlClient],
  })
    .annotate(McpSchema.EnabledWhen, enabled)
    .annotate(AcceptedUnadvertisedArguments, ["query"]),
);

const isAvalonChatError = Schema.is(AvalonChatError);

export const handlers = McpToolAccess.toLayer(AvalonPlaceToolkit, {
  avalon_place: McpToolAccess.reads(
    Effect.fn("AvalonPlace.find")(
      function* (input) {
        const about = placeQueryText(input);
        if (about === undefined)
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "Pass what the person asked about in about.",
          });
        const lead = yield* resolveLead(yield* McpInvocationContext);
        const people = yield* peopleBehind(lead);
        const audience = people && (people.askers.size > 0 ? people.askers : people.readers);
        const [person] = audience?.size === 1 ? audience : [];
        // No one person asking reads as a teammate, as does leading a project.
        const role = person === undefined ? undefined : yield* accessOf(lead.orgId, person);
        return placeAnswer(about, role ?? "member");
      },
      Effect.mapError((error) =>
        isAvalonChatError(error)
          ? error
          : new AvalonChatError({
              reason: "unavailable",
              message: "Avalon Flow's map is unavailable right now.",
            }),
      ),
    ),
  ),
});
