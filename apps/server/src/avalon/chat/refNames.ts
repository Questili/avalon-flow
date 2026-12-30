import type { AvalonAskBlock, AvalonAskBlocks } from "@t3tools/contracts/avalonAsk";
import type {
  AvalonMessageLinkTarget,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_LABEL_MAX,
  type AvalonRefToken,
  avalonRefsIn,
  avalonShortLabel,
  linkableText,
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
import { capText, oneLine } from "../text.ts";
import { LATER_TEAMMATE } from "./laterTeammate.ts";
import { phrasesOf, redact } from "./refPhrases.ts";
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

/** Which of these start the keys of records in the Spaces the company has now. */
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
  const kinds = Object.keys(c.kinds);
  const sql = yield* SqlClient.SqlClient;
  const ours = new Set<string>();
  for (const prefix of prefixes) {
    const start = `${prefix}-`;
    if (
      patterns.some((pattern) => pattern.startsWith(start)) ||
      (kept &&
        kinds.length > 0 &&
        (yield* sql`SELECT 1 FROM avalon_engine_keys k
          JOIN avalon_engine_ids i ON i.org_id = k.org_id AND i.rid = k.rid
          WHERE k.org_id = ${orgId} AND k.key >= ${start} AND k.key < ${prefixEnd(start)}
            AND substr(i.id, 1, instr(i.id, ':') - 1) IN ${sql.in(kinds)} LIMIT 1`).length > 0)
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
 * What Avalon wrote in place of an id: the name and the id it has now. Kept in place, `shown` (else
 * `text`) stands at `at` in the body where the agent wrote `said`; `hidden` where it tells nothing.
 * `quote` is an agent's words in a line of Avalon's own.
 */
// `card` is named on the message's card, or in the page an attachment's id stands for; `field` is
// the input it fills or the words kept there, with `text` as the person sees them.
const NamedKeys = Schema.Array(
  Schema.Struct({
    text: Schema.String,
    key: Schema.String,
    at: Schema.optionalKey(Schema.Int),
    said: Schema.optionalKey(Schema.String),
    shown: Schema.optionalKey(Schema.String),
    hidden: Schema.optionalKey(Schema.Literal(true)),
    card: Schema.optionalKey(Schema.Literal(true)),
    field: Schema.optionalKey(Schema.String),
    quote: Schema.optionalKey(Schema.Literal(true)),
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

/** The fields a card's closing words, and a question its message once asked, are kept under. */
export const OUTCOME_FIELD = "outcome";
export const LAPSED_FIELD = "lapsed";
/** How much of an agent's words a line of Avalon's own quotes. */
export const QUOTE_MAX = 300;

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
  /(?:^|\n)[ \t]*(?:(?:[-*+•>|]|\d+[.)]|#{1,6})[ \t]+)*(?:\*\*|["“(])?$|[.!?]["”)]?\s+$/u;
const nounAfter = (before: string, noun: Noun) =>
  AFTER_DETERMINER.test(before) ? noun : `${STARTS_SENTENCE.test(before) ? "A" : "a"} ${noun}`;

const QUOTES: Readonly<Record<string, string>> = { '"': '"', "“": "”" };
const WRAPS = [
  ["**", "**"],
  ['"', '"'],
  ["“", "”"],
  ["", ""],
] as const;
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

/** One stretch of a body and what stands in its place. */
interface Written {
  readonly token: string;
  readonly from: number;
  to: number;
  /** The hidden thing's noun, words to keep as they are, or a name between its marks. */
  readonly as:
    | { readonly noun: Noun }
    | { readonly words: string }
    | { readonly text: string; readonly open: string; close: string };
}

interface WriteOptions {
  /** The owner level reads it alone, so an id that names nothing is only a record long gone. */
  readonly owner?: boolean;
  /** Leaves out an id in brackets after words, `Logo files (tasks:4)`, as a page does. */
  readonly onPage?: boolean;
  /** For an agent: what its readers may all open keeps the id it is written with. */
  readonly keepsIds?: boolean;
  /** What was taken out of texts read with this one, which goes here too. */
  readonly phrases?: ReadonlyArray<string>;
  /** Places that count as words but hold no id to write, such as code on a page. */
  readonly shut?: (at: number) => boolean;
}

/** Every stretch of a body to write anew, in order. */
const stretchesOf = (
  body: string,
  refs: Pick<Refs, "named" | "nouns">,
  options: WriteOptions,
): { readonly all: ReadonlyArray<Written>; readonly phrases: ReadonlyArray<string> } => {
  const onPage = options.onPage === true;
  const tokens = avalonRefsIn(body).filter(
    ({ at, token }) =>
      options.shut?.(at) !== true && (refs.named.has(token) || refs.nouns.has(token)),
  );
  const all: Array<Written> = [];
  const phrases: Array<string> = [];
  // Where words an id before this one stands for end.
  let floor = 0;
  for (const [index, { at, end, token }] of tokens.entries()) {
    const ref = refs.named.get(token);
    const last = all.at(-1);
    const taken = floor;
    if (at < taken) continue;
    // A printed number that looks like a key is already what people call it.
    if (
      ref !== undefined &&
      (options.keepsIds === true || ref.name.toLowerCase() === token.toLowerCase())
    ) {
      floor = end;
      continue;
    }
    const push = (one: Written) => {
      all.push(one);
      floor = Math.max(floor, one.to);
    };
    const after = body.slice(end);
    const same = last?.token === token ? last : undefined;
    const aside =
      /[([]/u.test(body[at - 1] ?? "") && /[)\]]/u.test(body[end] ?? "")
        ? /\s?[([]$/u.exec(body.slice(0, at))!.index
        : undefined;
    // Leaves only the bracket out, by the word before it: a place is kept by words that stand there.
    const drop = (from: number) => {
      const word = onPage ? null : /\S+$/u.exec(body.slice(taken, from));
      if (!onPage && word === null) return false;
      push({
        token,
        from: word === null ? from : taken + word.index,
        to: end + 1,
        as: { words: word?.[0] ?? "" },
      });
      return true;
    };
    if (ref === undefined) {
      const as = { noun: refs.nouns.get(token)! };
      if (options.owner === true) {
        if (aside === undefined || !drop(aside)) push({ token, from: at, to: end, as });
        continue;
      }
      const ceiling = tokens[index + 1]?.at ?? body.length;
      const { stretches, drop: only } = redact(body, { from: at, to: end }, taken, ceiling);
      if (only !== undefined && !drop(aside!)) push({ token, from: at, to: end, as });
      for (const one of [...stretches].sort((a, b) => a.from - b.from)) {
        if (one.from < taken) continue;
        push({ token, ...one, as });
        const words =
          one.from <= at && one.to >= end
            ? [
                body.slice(one.from, at).replace(/\s*[([,:–—-]*\s*$/u, ""),
                body.slice(end, one.to).replace(/^[)\]]?[\s,:–—-]*/u, ""),
              ]
            : [body.slice(one.from, one.to)];
        phrases.push(...words.flatMap(phrasesOf));
      }
      continue;
    }
    if (aside !== undefined && onPage) {
      push({ token, from: aside, to: end + 1, as: { words: "" } });
      continue;
    }
    const { name, label } = ref;
    const short = (written: string) => (name.length > AVALON_LABEL_MAX ? label : written);
    const follows = titleAfter(after, name);
    if (follows !== undefined) {
      const { open, close, written } = follows;
      push({
        token,
        from: at,
        to: end + follows.end,
        as: { text: short(written), open, close },
      });
      continue;
    }
    if (aside !== undefined) {
      const gap = same === undefined ? undefined : body.slice(same.to, aside);
      if (same !== undefined && "text" in same.as && /^(?:\*\*|["”])?$/u.test(gap!)) {
        same.as.close += gap;
        same.to = end + 1;
        floor = same.to;
        continue;
      }
      const wrap = WRAPS.flatMap(([open, close]) => {
        const start = aside - close.length - name.length;
        const written = body.slice(Math.max(0, start), aside - close.length);
        return start - open.length >= taken &&
          body.startsWith(open, start - open.length) &&
          body.startsWith(close, aside - close.length) &&
          written.toLowerCase() === name.toLowerCase()
          ? [{ from: start, written, close }]
          : [];
      })[0];
      if (wrap !== undefined) {
        const { from, close, written } = wrap;
        push({ token, from, to: end + 1, as: { text: short(written), open: "", close } });
        continue;
      }
    }
    push({ token, from: at, to: end, as: { text: label, open: "", close: "" } });
  }
  return { all, phrases };
};

/**
 * `body` with each id or key written as people name it, a title set beside it said once; `a record`
 * where these readers may not be told, or there is none, with the words beside it, which may be its
 * title (`redact`). Code, links, addresses and what only looks like a key (`COVID-19`) stay.
 */
export function writeRefs(
  body: string,
  refs: Pick<Refs, "named" | "nouns">,
  options: WriteOptions = {},
): { readonly body: string; readonly names: ReadonlyArray<NamedKey> } {
  const { all, phrases } = stretchesOf(body, refs, options);
  const repeats = repeatsOf(body, all, [...phrases, ...(options.phrases ?? [])]);
  let out = "";
  let read = 0;
  const names: Array<NamedKey> = [];
  for (const { token, from, to, as } of [...all, ...repeats].sort((a, b) => a.from - b.from)) {
    out += body.slice(read, from);
    read = to;
    const text = "noun" in as ? nounAfter(out, as.noun) : "words" in as ? as.words : as.text;
    const shown = "open" in as ? `${as.open}${text}${as.close}` : text;
    names.push({
      text,
      key: refs.named.get(token)?.key ?? token,
      at: out.length,
      said: body.slice(from, to),
      ...(shown === text ? {} : { shown }),
      ...("text" in as ? {} : { hidden: true as const }),
    });
    out += shown;
  }
  return { body: out + body.slice(read), names };
}

/** Where words taken out beside an id are said again: they go the same way, whatever they are. */
const repeatsOf = (
  body: string,
  all: ReadonlyArray<Written>,
  phrases: ReadonlyArray<string>,
): ReadonlyArray<Written> => {
  const found: Array<Written> = [];
  const token = all.find((one) => "noun" in one.as)?.token ?? "";
  const noun = all.flatMap((one) => ("noun" in one.as ? [one.as.noun] : []))[0] ?? "record";
  const unique = [...new Set(phrases)].sort((a, b) => b.length - a.length);
  const text = unique.length === 0 ? "" : linkableText(body);
  for (const phrase of unique)
    for (const {
      index: from,
      0: { length },
    } of text.matchAll(
      new RegExp(
        `(?<![\\p{L}\\p{N}])${RegExp.escape(phrase)}(?![\\p{L}\\p{N}])`,
        /\s/u.test(phrase) ? "giu" : "gu",
      ),
    )) {
      const to = from + length;
      if ([...all, ...found].every((one) => to <= one.from || from >= one.to))
        found.push({ token, from, to, as: { noun } });
    }
  return found;
};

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

/** Texts read together, each as `writeRefs` writes it for these people. */
const togetherFor = Effect.fn("AvalonRefNames.togetherFor")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  texts: ReadonlyArray<string>,
  keepsIds = false,
) {
  const tokens = texts.flatMap(avalonRefsIn);
  const readers = yield* readersOf(orgId, people);
  const refs = yield* refsFor(orgId, readers, tokens);
  const options = { owner: readers.viewer._tag === "ownerLevel", keepsIds };
  const phrases = texts.flatMap((text) => stretchesOf(text, refs, options).phrases);
  return {
    refs,
    tokens,
    write: (text: string) => writeRefs(text, refs, { ...options, phrases }).body,
  };
});

/** Plain words an agent wrote for these people, as `writeRefs` writes them; in the same order. */
export const plainRefs = Effect.fn("AvalonRefNames.plainRefs")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  texts: ReadonlyArray<string>,
) {
  if (!texts.some((text) => avalonRefsIn(text).length > 0)) return texts;
  return texts.map((yield* togetherFor(orgId, people, texts)).write);
});

/**
 * Words as they are stored: written for nobody, so they name nothing whoever reads them raw. Each
 * reader's names are written back from the words as the agent wrote them, kept beside.
 */
export const refsForNobody = Effect.fn("AvalonRefNames.refsForNobody")(function* (
  orgId: AvalonOrgId,
  text: string,
) {
  const tokens = avalonRefsIn(text);
  if (tokens.length === 0) return text;
  const { named, nouns } = yield* refsFor(orgId, yield* readersOf(orgId, [LATER_TEAMMATE]), tokens);
  // What even a new teammate may open may be closed to them later.
  const open = tokens.flatMap(({ token, form }): ReadonlyArray<readonly [string, Noun]> => {
    if (!named.has(token)) return [];
    const isDoc = form === "key" && prefixOf(token) === "D";
    return [[token, form === "file" ? "file" : isDoc ? "doc" : "record"]];
  });
  return writeRefs(text, { named: new Map(), nouns: new Map([...nouns, ...open]) }).body;
});

/** `plainRefs` for an agent whose turn these people are behind: ids stay on what they may all open. */
export const agentRefs = Effect.fn("AvalonRefNames.agentRefs")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  texts: ReadonlyArray<string>,
) {
  if (!texts.some((text) => avalonRefsIn(text).length > 0)) return texts;
  return texts.map((yield* togetherFor(orgId, people, texts, true)).write);
});

/**
 * A question card as the people it is put to read it, and what it names (`keepCardNames`). Only the
 * card changes: the question keeps the agent's own words, which later checks and the agent read. A
 * card that sends or drafts something shows exactly that, so its detail stays. What a field sends
 * back untouched is still what the agent put there (`fieldsAsked`).
 */
export const cardForReaders = Effect.fn("AvalonRefNames.cardForReaders")(function* <
  C extends {
    readonly question: string;
    readonly detail?: string | undefined;
    readonly options: ReadonlyArray<{ readonly label: string }>;
    readonly draft?: unknown;
    readonly send?: unknown;
    readonly blocks?: AvalonAskBlocks | undefined;
  },
>(orgId: AvalonOrgId, people: ReadonlyArray<AvalonPersonId>, card: C) {
  const none: ReadonlyArray<NamedKey> = [];
  if (card.send !== undefined) return { card, names: none };
  const own = card.draft === undefined ? card.detail : undefined;
  const blocks = card.draft === undefined ? card.blocks : undefined;
  const wordsIn = (block: AvalonAskBlock) =>
    (["text", "label", "value", "fallback"] as const).flatMap((field) => {
      const words = (block as Partial<Record<typeof field, unknown>>)[field];
      return typeof words === "string" ? [words] : [];
    });
  const texts = [
    card.question,
    own ?? "",
    ...card.options.map((one) => one.label),
    ...[...(blocks?.show ?? []), ...(blocks?.ask ?? [])].flatMap(wordsIn),
  ];
  if (!texts.some((text) => avalonRefsIn(text).length > 0)) return { card, names: none };
  const { refs, tokens, write } = yield* togetherFor(orgId, people, texts);
  const used = new Map<string, number>();
  const options = card.options.map((one) => {
    const label = write(one.label);
    const again = (used.get(label) ?? 0) + 1;
    used.set(label, again);
    // Two hidden things read alike; their buttons may not.
    return { ...one, label: again === 1 || label === one.label ? label : `${label} (${again})` };
  });
  const block = <B extends AvalonAskBlock>(one: B): B => ({
    ...one,
    fallback: capText(write(one.fallback), 600),
    ...("text" in one ? { text: write(one.text) } : {}),
    ...("label" in one ? { label: capText(write(one.label), 80) } : {}),
    ...("value" in one && typeof one.value === "string"
      ? { value: capText(write(one.value), 200) }
      : {}),
  });
  const ask = blocks?.ask.map(block);
  const fields = (blocks?.ask ?? []).flatMap((one, index): ReadonlyArray<NamedKey> => {
    const shown = ask![index]!;
    return one.type === "value" &&
      "id" in one &&
      "value" in shown &&
      typeof one.value === "string" &&
      typeof shown.value === "string" &&
      shown.value !== one.value
      ? [{ text: shown.value, key: one.value, card: true, field: one.id }]
      : [];
  });
  return {
    card: {
      ...card,
      question: write(card.question),
      ...(own === undefined ? {} : { detail: write(own) }),
      options,
      ...(blocks === undefined
        ? {}
        : {
            blocks: {
              ...blocks,
              show: blocks.show.map(block),
              ask: ask!,
              buttons: blocks.buttons.map((one, index) =>
                one.label === card.options[index]?.label
                  ? { ...one, label: options[index]!.label }
                  : one,
              ),
            },
          }),
    },
    names: [...(yield* namesOnCard(orgId, tokens, refs)), ...fields],
  };
});

/** What a card or page made of these ids names, to judge who may read it later. */
export const namesOnCard = Effect.fn("AvalonRefNames.namesOnCard")(function* (
  orgId: AvalonOrgId,
  tokens: ReadonlyArray<Pick<AvalonRefToken, "token">>,
  refs: Refs,
) {
  const names = [...new Set(tokens.map((one) => one.token))].flatMap(
    (token): ReadonlyArray<NamedKey> => {
      const ref = refs.named.get(token);
      if (ref !== undefined) return [{ text: ref.label, key: ref.key, card: true }];
      return refs.nouns.has(token) ? [{ text: token, key: token, card: true, hidden: true }] : [];
    },
  );
  return yield* withCurrentKeys(orgId, names);
});

/** The same for words on a card that these people read. */
export const namesIn = Effect.fn("AvalonRefNames.namesIn")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  words: string,
) {
  const tokens = avalonRefsIn(words);
  if (tokens.length === 0) return [];
  const refs = yield* refsFor(orgId, yield* readersOf(orgId, people), tokens);
  return yield* namesOnCard(orgId, tokens, refs);
});

/** Keeps what a posted card names, for who may still read it and what its fields send back. */
export const keepCardNames = Effect.fn("AvalonRefNames.keepCardNames")(function* (
  orgId: AvalonOrgId,
  messageId: string,
  names: ReadonlyArray<NamedKey>,
  /** Beside what the card already names, as its closing words are. */
  more = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = ((yield* namesOf(orgId, [messageId])).get(messageId) ?? []).filter(
    (one) => more || one.card !== true,
  );
  const now = [...held, ...names];
  if (now.length === 0)
    return void (yield* sql`DELETE FROM avalon_message_names
      WHERE org_id = ${orgId} AND message_id = ${messageId}`);
  yield* sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
    VALUES (${orgId}, ${messageId}, ${encodeNames(now)})
    ON CONFLICT (org_id, message_id) DO UPDATE SET names_json = excluded.names_json`;
});

/** A card's filled fields as the agent put them, where the person left the name standing. */
export const fieldsAsked = Effect.fn("AvalonRefNames.fieldsAsked")(function* (
  orgId: AvalonOrgId,
  messageId: string,
  values: Readonly<Record<string, string>>,
) {
  const names = (yield* namesOf(orgId, [messageId])).get(messageId) ?? [];
  return Object.fromEntries(
    Object.entries(values).map(([id, value]) => [
      id,
      names.find((one) => one.field === id && one.text === value)?.key ?? value,
    ]),
  );
});

/**
 * Of these cards and pages (by message or attachment id), those that name something one of these
 * people can't open now, closed to them or gone alike.
 */
export const namesShut = Effect.fn("AvalonRefNames.namesShut")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  ids: ReadonlyArray<string>,
  except?: string,
) {
  const tokens = new Map(
    [...(yield* namesOf(orgId, [...new Set(ids)]))].map(([id, names]) => [
      id,
      names.flatMap((one) =>
        one.card === true && one.hidden !== true && one.field === undefined && one.key !== except
          ? avalonRefsIn(one.key)
          : [],
      ),
    ]),
  );
  const all = [...tokens.values()].flat();
  if (all.length === 0) return new Set<string>();
  const readers = yield* readersOf(orgId, people);
  if (readers.viewer._tag === "ownerLevel") return new Set<string>();
  const { nouns } = yield* refsFor(orgId, readers, all);
  return new Set(
    [...tokens].flatMap(([id, some]) => (some.some((one) => nouns.has(one.token)) ? [id] : [])),
  );
});

/** Whether a posted card names something this person can't open now. */
export const cardNamesShut = Effect.fn("AvalonRefNames.cardNamesShut")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  widgetId: string,
  except?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [card] = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
    FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = ${widgetId}`;
  return (
    card !== undefined && (yield* namesShut(orgId, [personId], [card.messageId], except)).size > 0
  );
});
