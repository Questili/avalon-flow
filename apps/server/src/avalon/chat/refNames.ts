import {
  type AvalonMessageLinkTarget,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import {
  AVALON_LABEL_MAX,
  type AvalonRefToken,
  avalonRefsIn,
  avalonShortLabel,
} from "@t3tools/shared/avalonMentions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { docSeenBy } from "../docs/access.ts";
import { chips as fileChips } from "../files/visibility.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { kindOfId } from "../spaceEngine/engine.ts";
import { hasKeysTable, prefixEnd } from "../spaceEngine/search/keys.ts";
import { numberFields, patternOf } from "../spaceEngine/serials.ts";
import {
  currentRecordId,
  type NamedRecord,
  recordsNamed,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { readCatalog } from "../spaceEngine/store/catalog.ts";
import type { Who } from "../spaceEngine/types.ts";
import { oneLine } from "../text.ts";
import { AVALON_OWNER_LEVEL, type AvalonViewer, viewerOfPeople } from "../work/teamView.ts";

// What people read in place of Avalon's own ids and keys, worked out for whoever reads.

/** The people a text is for: a name is written only where all of them may open what it names. */
export interface RefReaders {
  readonly people: ReadonlyArray<AvalonPersonId>;
  readonly viewer: AvalonViewer;
}

export const readersOf = Effect.fn("AvalonRefNames.readersOf")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
) {
  const restricted: Array<AvalonPersonId> = [];
  for (const personId of people)
    if (!(yield* ownerLevel(orgId, personId))) restricted.push(personId);
  return {
    people,
    viewer: restricted.length === 0 ? AVALON_OWNER_LEVEL : viewerOfPeople(restricted),
  } satisfies RefReaders;
});

/** The same readers as Spaces know them; the owner level reads as one. */
export const whosOf = (
  orgId: AvalonOrgId,
  { viewer }: RefReaders,
): Effect.Effect<
  ReadonlyArray<Who>,
  Effect.Error<ReturnType<typeof whoFor>>,
  SqlClient.SqlClient
> =>
  viewer._tag === "ownerLevel"
    ? Effect.succeed([systemWho()])
    : Effect.forEach(viewer.people, (personId) => whoFor(orgId, personId));

export const chatPeople = Effect.fn("AvalonRefNames.chatPeople")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const members = yield* sql<{ personId: AvalonPersonId }>`SELECT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL ORDER BY person_id`;
  return members.map((member) => member.personId);
});

/** What a token stands for, to readers who may all open it. */
export interface RefName {
  /** The id it has now. */
  readonly key: string;
  /** Null for a file in Trash: named, with nothing to open. */
  readonly to: AvalonMessageLinkTarget | null;
  /** Its printed number, else its title. */
  readonly name: string;
  readonly label: string;
  readonly note: string | null;
}
type Noun = "record" | "file" | "doc";
export interface Refs {
  readonly named: ReadonlyMap<string, RefName>;
  /**
   * Avalon's own ids and keys nobody here may be told more of. One that is hidden and one that
   * never was are told apart nowhere: this says only what sort of thing the id is written like.
   */
  readonly nouns: ReadonlyMap<string, Noun>;
  /** Each of `numbers` that is one record to all of them. */
  readonly records: ReadonlyMap<string, NamedRecord>;
}

/** Where a record goes, and the line shown over it: "Logo files · Task". */
export const recordLink = (one: NamedRecord) => ({
  to: { _tag: "record" as const, key: one.id, kind: "record" as const, space: one.space },
  note: one.title === null ? one.one : `${one.title} · ${one.one}`,
});
export const docLink = (doc: { readonly key: string; readonly title: string }) => ({
  to: { _tag: "record" as const, key: doc.key, kind: "doc" as const },
  note: doc.title,
});

/** Whether the company's records are, or were, called by keys that start this way. */
const keyPrefixes = Effect.fn("AvalonRefNames.keyPrefixes")(function* (
  orgId: AvalonOrgId,
  prefixes: ReadonlySet<string>,
) {
  if (prefixes.size === 0) return new Set<string>();
  const { c } = yield* (yield* spaceStore()).company(orgId);
  const patterns = Object.values(c.kinds).flatMap((kind) =>
    numberFields(kind).map((field) => patternOf(field.d).toUpperCase()),
  );
  const kept = yield* hasKeysTable();
  const sql = yield* SqlClient.SqlClient;
  const ours = new Set<string>();
  for (const prefix of prefixes) {
    const start = `${prefix}-`;
    if (
      patterns.some((pattern) => pattern.startsWith(start)) ||
      (kept &&
        (yield* sql`SELECT 1 FROM avalon_engine_keys WHERE org_id = ${orgId}
          AND key >= ${start} AND key < ${prefixEnd(start)} LIMIT 1`).length > 0)
    )
      ours.add(prefix);
  }
  return ours;
});

const prefixOf = (key: string) => key.slice(0, key.indexOf("-"));

/** Everything `tokens` and `numbers` name to these readers, read once for a batch of texts. */
export const refsFor = Effect.fn("AvalonRefNames.refsFor")(function* (
  orgId: AvalonOrgId,
  readers: RefReaders,
  tokens: ReadonlyArray<Pick<AvalonRefToken, "token" | "form">>,
  numbers: ReadonlyArray<string> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const forms = new Map(tokens.map((one) => [one.token, one.form]));
  const of = (...wanted: ReadonlyArray<AvalonRefToken["form"]>) =>
    [...forms].flatMap(([token, form]) => (wanted.includes(form) ? [token] : []));
  const named = new Map<string, RefName>();
  const add = (token: string, ref: Omit<RefName, "label">) =>
    named.set(token, { ...ref, label: avalonShortLabel(ref.name) });

  const files = of("file");
  if (files.length > 0)
    for (const chip of yield* fileChips(
      orgId,
      { _tag: "agent", agentId: "", people: readers.people, wakeupId: "" },
      files,
    )) {
      if (chip._tag !== "open" && chip._tag !== "trashed") continue;
      add(chip.id, {
        key: chip.id,
        name: oneLine(chip.name),
        ...(chip._tag === "trashed"
          ? { to: null, note: null }
          : {
              to: {
                _tag: "file",
                id: chip.id,
                ...(chip.kind === "folder" ? { folder: true as const } : {}),
              },
              note: chip.path === "" ? chip.name : `${chip.name} · ${chip.path}`,
            }),
      });
    }

  const ids = of("key", "record", "old");
  const asked = [...new Set([...ids, ...numbers])];
  const records =
    asked.length === 0
      ? new Map<string, NamedRecord>()
      : yield* recordsNamed(orgId, yield* whosOf(orgId, readers), asked);
  for (const token of ids) {
    const one = records.get(token);
    if (one === undefined) continue;
    const name = oneLine(one.number ?? one.title ?? "");
    if (name !== "") add(token, { key: one.id, name, ...recordLink(one) });
  }
  const docIds = of("key", "old");
  if (docIds.length > 0)
    for (const doc of yield* sql<{ id: string; key: string; title: string }>`SELECT
        r.record_id AS id, r.key, r.title FROM avalon_docs r
      WHERE r.org_id = ${orgId} AND (r.key IN ${sql.in(docIds)} OR r.record_id IN ${sql.in(docIds)})
        AND ${docSeenBy(sql, readers.viewer)}`)
      for (const said of [doc.key, doc.id])
        if (forms.has(said) && oneLine(doc.title) !== "")
          add(said, { key: doc.key, name: oneLine(doc.title), ...docLink(doc) });

  const nouns = new Map<string, Noun>();
  const unknown = [...forms].filter(([token]) => !named.has(token));
  const kinds = new Set<string>();
  if (unknown.some(([, form]) => form === "record")) {
    const { c } = yield* (yield* spaceStore()).company(orgId);
    for (const kind of Object.keys(c.kinds)) kinds.add(kind);
    // A kind the company took out left its ids in old words.
    for (const kind of (yield* readCatalog(orgId)).keys()) kinds.add(kind);
  }
  const prefixes = yield* keyPrefixes(
    orgId,
    new Set(unknown.flatMap(([token, form]) => (form === "key" ? [prefixOf(token)] : []))),
  );
  for (const [token, form] of unknown) {
    if (form === "file") nouns.set(token, "file");
    else if (form === "old" || (form === "record" && kinds.has(kindOfId(token))))
      nouns.set(token, "record");
    else if (form === "key" && prefixOf(token) === "D") nouns.set(token, "doc");
    else if (form === "key" && prefixes.has(prefixOf(token))) nouns.set(token, "record");
  }
  return { named, nouns, records } satisfies Refs;
});

/**
 * What Avalon wrote in place of an id: the name and the id it has now. Messages from before `at`
 * was kept hold those two alone. With it, `shown` (else `text`) stands at `at` in the stored body
 * where the agent wrote `said`; `hidden` where the words tell nothing of what it is.
 */
const NamedKeys = Schema.Array(
  Schema.Struct({
    text: Schema.String,
    key: Schema.String,
    at: Schema.optionalKey(Schema.Int),
    said: Schema.optionalKey(Schema.String),
    shown: Schema.optionalKey(Schema.String),
    hidden: Schema.optionalKey(Schema.Literal(true)),
  }),
);
export type NamedKey = (typeof NamedKeys.Type)[number];
const decodeNames = Schema.decodeUnknownOption(Schema.fromJsonString(NamedKeys));
export const encodeNames = Schema.encodeSync(Schema.fromJsonString(NamedKeys));

/** What was written over ids in each of these messages. */
export const namesOf = Effect.fn("AvalonRefNames.namesOf")(function* (
  orgId: AvalonOrgId,
  messageIds: ReadonlyArray<string>,
) {
  if (messageIds.length === 0) return new Map<string, ReadonlyArray<NamedKey>>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; names: string }>`SELECT message_id AS id,
      names_json AS names FROM avalon_message_names
    WHERE org_id = ${orgId} AND message_id IN ${sql.in(messageIds)}`;
  return new Map(
    rows.map((row) => [
      row.id,
      Option.getOrElse(decodeNames(row.names), (): ReadonlyArray<NamedKey> => []),
    ]),
  );
});

const shownOf = (one: NamedKey) => one.shown ?? one.text;

/** The body as the agent wrote it, ids and all: only for agents, and to write it for a reader. */
export const asWritten = (body: string, names: ReadonlyArray<NamedKey>) => {
  let out = body;
  for (const one of names.toSorted((a, b) => (b.at ?? -1) - (a.at ?? -1))) {
    if (one.at === undefined || one.said === undefined) continue;
    const end = one.at + shownOf(one).length;
    // Words changed since are left as they are.
    if (body.slice(one.at, end) === shownOf(one))
      out = out.slice(0, one.at) + one.said + out.slice(end);
  }
  return out;
};

/** The same names in a body that had one stretch written into it, as a longer reply or a brief's lines. */
export const carryNames = (
  before: string,
  after: string,
  names: ReadonlyArray<NamedKey>,
): ReadonlyArray<NamedKey> => {
  const most = Math.min(before.length, after.length);
  let head = 0;
  while (head < most && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < most - head && before.at(-1 - tail) === after.at(-1 - tail)) tail += 1;
  return names.flatMap((one): ReadonlyArray<NamedKey> => {
    if (one.at === undefined || one.at + shownOf(one).length <= head) return [one];
    if (one.at >= before.length - tail)
      return [{ ...one, at: one.at + after.length - before.length }];
    return one.hidden === true ? [] : [{ text: one.text, key: one.key }];
  });
};

const AFTER_DETERMINER =
  /(?<![\p{L}\p{N}])(?:the|an?|this|that|each|every|any|no|my|your|our|their|his|her|its)\s+$/iu;
const STARTS_SENTENCE =
  /(?:^|\n)[ \t]*(?:(?:[-*+•>]|\d+[.)]|#{1,6})[ \t]+)*(?:\*\*|["“(])?$|[.!?]["”)]?\s+$/u;
const nounAfter = (before: string, noun: Noun) =>
  AFTER_DETERMINER.test(before) ? noun : `${STARTS_SENTENCE.test(before) ? "A" : "a"} ${noun}`;

const QUOTES: Readonly<Record<string, string>> = { '"': '"', "“": "”" };
const WRAPS = [
  ["**", "**"],
  ['"', '"'],
  ["“", "”"],
  ["", ""],
] as const;
/** A title an agent set beside an id, by how it is written alone. */
const TITLE_AFTER = /^(?: \((?:"[^"\n]+"|“[^”\n]+”)\)|(?:, |:? | [–-] )(?:"[^"\n]+"|“[^”\n]+”))/u;
const TITLE_BEFORE = /(?:\*\*[^*\n]+\*\*|"[^"\n]+"|“[^”\n]+”)$/u;

/** The title written straight after an id, `W-1, "Logo files"`, and where it ends. */
const titleAfter = (after: string, name: string) => {
  const lead = /^(, | \(|:? | [–-] )(["“]?)/u.exec(after);
  if (lead === null) return undefined;
  const from = lead[0].length;
  const written = after.slice(from, from + name.length);
  if (written.toLowerCase() !== name.toLowerCase()) return undefined;
  let end = from + name.length;
  const open = lead[2]!;
  const close = QUOTES[open] ?? "";
  if (!after.startsWith(close, end)) return undefined;
  end += close.length;
  if (lead[1] === " (") {
    if (after[end] !== ")") return undefined;
    return { open, written, close, end: end + 1 };
  }
  if (lead[1] === ", " && open === "") {
    const rest = after.slice(end);
    if (rest !== "" && !/^(?:[.,;:!?)\]\n]| [–—-](?:\s|$)| \()/u.test(rest)) return undefined;
  }
  return { open, written, close, end };
};

/**
 * `body` with each id or key written as people name it: the printed number, else the title, cut
 * short; `a record` where these readers may not be told, or there is none. A title the agent set
 * beside its id is said once, and beside an id they can't be told of, not at all. Code, links and
 * anything Avalon can't call its own (`COVID-19`) stay as written.
 */
export function writeRefs(
  body: string,
  refs: Pick<Refs, "named" | "nouns">,
  options: {
    /** The owner level reads it alone, so an id that names nothing is only a record long gone. */
    readonly owner?: boolean;
    /** Leaves out an id in brackets after words, `Logo files (tasks:4)`. */
    readonly dropAsides?: boolean;
  } = {},
): { readonly body: string; readonly names: ReadonlyArray<NamedKey> } {
  const names: Array<NamedKey & { readonly at: number; readonly said: string }> = [];
  let out = "";
  let read = 0;
  /** Where the last name written ends, in `out`. */
  let taken = 0;
  const write = (
    from: number,
    to: number,
    one: { readonly key: string; readonly text: string; readonly shown: string },
    hidden = false,
  ) => {
    const last = names.at(-1);
    // A title said after its own name joins that name.
    const joined = last !== undefined && from < taken;
    const at = joined ? last.at : from;
    // Past `taken`, `out` is the body as written, so a place in one is a place in the other.
    const since = body.slice(read - (out.length - (joined ? taken : from)), to);
    const said = joined ? last.said + since : since;
    const shown = out.slice(at, from) + one.shown;
    if (joined) names.pop();
    out = out.slice(0, from) + one.shown;
    read = to;
    taken = out.length;
    names.push({
      text: one.text,
      key: one.key,
      at,
      said,
      ...(shown === one.text ? {} : { shown }),
      ...(hidden ? { hidden: true as const } : {}),
    });
  };
  for (const { at, end, token } of avalonRefsIn(body)) {
    const ref = refs.named.get(token);
    const noun = refs.nouns.get(token);
    if ((ref === undefined && noun === undefined) || at < read) continue;
    // A printed number that looks like a key is already what people call it.
    if (ref?.name.toLowerCase() === token.toLowerCase()) continue;
    out += body.slice(read, at);
    read = at;
    const after = body.slice(end);
    const aside = out.endsWith(" (") && after.startsWith(")");
    if (aside && options.dropAsides === true) {
      out = out.slice(0, -2);
      read = end + 1;
      taken = Math.min(taken, out.length);
      continue;
    }
    if (ref === undefined) {
      const key = token;
      if (aside) {
        const before = out.slice(0, -2);
        const title = options.owner === true ? null : TITLE_BEFORE.exec(before);
        if (title !== null && title.index >= taken) {
          const text = nounAfter(before.slice(0, title.index), noun!);
          write(title.index, end + 1, { key, text, shown: text }, true);
          continue;
        }
        const word = /\S+$/u.exec(before);
        if (word !== null && word.index >= taken) {
          write(word.index, end + 1, { key, text: word[0], shown: word[0] }, true);
          continue;
        }
      }
      const beside = options.owner === true ? null : TITLE_AFTER.exec(after);
      const text = nounAfter(out, noun!);
      write(out.length, end + (beside?.[0].length ?? 0), { key, text, shown: text }, true);
      continue;
    }
    const { key, name, label } = ref;
    const short = (written: string) => (name.length > AVALON_LABEL_MAX ? label : written);
    const follows = titleAfter(after, name);
    if (follows !== undefined) {
      const text = short(follows.written);
      const shown = `${follows.open}${text}${follows.close}`;
      write(out.length, end + follows.end, { key, text, shown });
      continue;
    }
    if (aside) {
      const before = out.slice(0, -2);
      const last = names.at(-1);
      const found = [name, label].flatMap((title) =>
        WRAPS.flatMap(([open, close]) => {
          const whole = open.length + title.length + close.length;
          const from = before.length - whole;
          const written = before.slice(from + open.length, before.length - close.length);
          return from >= 0 &&
            before.startsWith(open, from) &&
            before.endsWith(close) &&
            written.toLowerCase() === title.toLowerCase() &&
            (from + open.length >= taken || (last?.key === key && from + open.length >= last.at))
            ? [{ from: from + open.length, written, close }]
            : [];
        }),
      )[0];
      if (found !== undefined) {
        const text = short(found.written);
        write(found.from, end + 1, { key, text, shown: `${text}${found.close}` });
        continue;
      }
    }
    write(out.length, end, { key, text: label, shown: label });
  }
  return { body: out + body.slice(read), names };
}

/** The id a hidden thing has now, so what the text was about is still known to Avalon itself. */
export const withCurrentKeys = Effect.fn("AvalonRefNames.withCurrentKeys")(function* (
  orgId: AvalonOrgId,
  names: ReadonlyArray<NamedKey>,
) {
  return yield* Effect.forEach(names, (one) =>
    one.hidden !== true
      ? Effect.succeed(one)
      : Effect.map(currentRecordId(orgId, one.key), (id) =>
          id === undefined ? one : { ...one, key: id },
        ),
  );
});

/** Plain words an agent wrote for these people, as `writeRefs` writes them; in the same order. */
export const plainRefs = Effect.fn("AvalonRefNames.plainRefs")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  texts: ReadonlyArray<string>,
) {
  const tokens = texts.flatMap(avalonRefsIn);
  if (tokens.length === 0) return texts;
  const readers = yield* readersOf(orgId, people);
  const refs = yield* refsFor(orgId, readers, tokens);
  const owner = readers.viewer._tag === "ownerLevel";
  return texts.map((text) => writeRefs(text, refs, { owner }).body);
});

/**
 * A question card as the people it is put to read it. Only the card changes: the question keeps the
 * agent's own words, which later checks and the agent read. A card that sends or drafts something
 * shows exactly that, so its detail stays.
 */
export const cardForReaders = Effect.fn("AvalonRefNames.cardForReaders")(function* <
  C extends {
    readonly question: string;
    readonly detail?: string | undefined;
    readonly options: ReadonlyArray<{ readonly label: string }>;
    readonly draft?: unknown;
    readonly send?: unknown;
  },
>(orgId: AvalonOrgId, people: ReadonlyArray<AvalonPersonId>, card: C) {
  if (card.send !== undefined) return card;
  const own = card.draft === undefined ? card.detail : undefined;
  const [question, detail, ...labels] = yield* plainRefs(orgId, people, [
    card.question,
    own ?? "",
    ...card.options.map((one) => one.label),
  ]);
  const used = new Map<string, number>();
  return {
    ...card,
    question: question!,
    ...(own === undefined ? {} : { detail: detail! }),
    options: card.options.map((one, index) => {
      const label = labels[index]!;
      const again = (used.get(label) ?? 0) + 1;
      used.set(label, again);
      // Two hidden things read alike; their buttons may not.
      return { ...one, label: again === 1 || label === one.label ? label : `${label} (${again})` };
    }),
  };
});

const ATTRIBUTES = String.raw`(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^'">])*`;
// What a page never shows as words, and code, which stays as written here as in a message.
const HTML_PART = new RegExp(
  String.raw`<!--[\s\S]*?(?:-->|$)` +
    String.raw`|<(script|style|code|pre|kbd|samp|textarea|template)\b${ATTRIBUTES}(?:>|$)[\s\S]*?(?:</\1\s*>|$)` +
    String.raw`|<[a-z/!?]${ATTRIBUTES}(?:>|$)|([^<]+|<)`,
  "gi",
);
const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const eachHtmlText = (html: string, each: (text: string) => string) =>
  html.replace(HTML_PART, (part, _element: string | undefined, text: string | undefined) =>
    text === undefined ? part : each(text),
  );

/** A page an agent drew for these people: ids in the words it shows, never in its tags or scripts. */
export const htmlRefs = Effect.fn("AvalonRefNames.htmlRefs")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  html: string,
) {
  const tokens: Array<AvalonRefToken> = [];
  eachHtmlText(html, (text) => {
    tokens.push(...avalonRefsIn(text));
    return text;
  });
  if (tokens.length === 0) return html;
  const readers = yield* readersOf(orgId, people);
  const { named, nouns } = yield* refsFor(orgId, readers, tokens);
  const refs = {
    nouns,
    named: new Map(
      [...named].map(([token, ref]) => [
        token,
        { ...ref, name: escapeHtml(ref.name), label: escapeHtml(ref.label) },
      ]),
    ),
  };
  const owner = readers.viewer._tag === "ownerLevel";
  return eachHtmlText(html, (text) => writeRefs(text, refs, { owner, dropAsides: true }).body);
});
