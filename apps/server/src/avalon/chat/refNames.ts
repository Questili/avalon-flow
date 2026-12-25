import {
  type AvalonAskBlock,
  type AvalonAskBlocks,
  type AvalonMessageLinkTarget,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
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
  /** What those are called, to take their names out of the words around their ids. Never shown. */
  readonly hidden: ReadonlyMap<string, ReadonlyArray<string>>;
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
  const hidden =
    readers.viewer._tag === "ownerLevel"
      ? new Map<string, ReadonlyArray<string>>()
      : yield* titlesHeldBack(orgId, nouns, forms);
  return { named, nouns, hidden, records } satisfies Refs;
});

/** What hidden things are called, read past every reader: only ever to take the words out. */
const titlesHeldBack = Effect.fn("AvalonRefNames.titlesHeldBack")(function* (
  orgId: AvalonOrgId,
  nouns: ReadonlyMap<string, Noun>,
  forms: ReadonlyMap<string, AvalonRefToken["form"]>,
) {
  const titles = new Map<string, ReadonlyArray<string>>();
  const add = (token: string, names: ReadonlyArray<string | null>) => {
    const said = names.flatMap((name) => {
      const line = oneLine(name ?? "");
      return line.length < 2 ? [] : [line, avalonShortLabel(line)];
    });
    titles.set(token, [...new Set([...(titles.get(token) ?? []), ...said])]);
  };
  const files = [...nouns.keys()].filter((token) => forms.get(token) === "file");
  const others = [...nouns.keys()].filter((token) => forms.get(token) !== "file");
  if (files.length > 0)
    for (const chip of yield* fileChips(orgId, { _tag: "system" }, files))
      if (chip._tag === "open" || chip._tag === "trashed") add(chip.id, [chip.name]);
  if (others.length === 0) return titles;
  for (const [token, one] of yield* recordsNamed(orgId, [systemWho()], others))
    add(token, [one.title, one.number]);
  const sql = yield* SqlClient.SqlClient;
  for (const doc of yield* sql<{ id: string; key: string; title: string }>`SELECT
      record_id AS id, key, title FROM avalon_docs WHERE org_id = ${orgId}
        AND (key IN ${sql.in(others)} OR record_id IN ${sql.in(others)})`)
    for (const said of [doc.key, doc.id]) if (nouns.has(said)) add(said, [doc.title]);
  return titles;
});

/**
 * What Avalon wrote in place of an id: the name and the id it has now. Messages from before `at`
 * was kept hold those two alone. With it, `shown` (else `text`) stands at `at` in the stored body
 * where the agent wrote `said`; `hidden` where the words tell nothing of what it is. `card` is
 * something named on the message's card: `field` is the input it fills, `text` as the person sees it.
 */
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
 * Where a hidden thing's titles are written: anywhere, for one no one would say by chance; a plain
 * word such as "Logo" only beside its id, or alone in its place on a page. Taking it out tells that
 * a title matched, which leaving it in would say outright.
 */
const titlePlaces = (
  body: string,
  hidden: ReadonlyMap<string, ReadonlyArray<string>>,
  onPage: boolean,
) => {
  if (hidden.size === 0) return [];
  const text = linkableText(body);
  return [...hidden].flatMap(([token, titles]) =>
    titles.flatMap((title) => {
      const own = title.length > 4 && /[\s\d./_-]/u.test(title);
      const places = text.matchAll(
        new RegExp(
          `(?<![\\p{L}\\p{N}])${RegExp.escape(title)}(?![\\p{L}\\p{N}])`,
          own ? "giu" : "gu",
        ),
      );
      const id = RegExp.escape(token);
      const before = new RegExp(`(?<![\\p{L}\\p{N}_])${id}[^\\p{L}\\p{N}]{1,5}$`, "u");
      const after = new RegExp(`^[^\\p{L}\\p{N}]{1,5}${id}(?![\\p{L}\\p{N}_])`, "u");
      return [...places].flatMap(({ index: at, 0: { length } }) =>
        own ||
        (onPage && text.trim() === title) ||
        before.test(text.slice(0, at)) ||
        after.test(text.slice(at + length))
          ? [{ at, end: at + length, token, title: true as const }]
          : [],
      );
    }),
  );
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

/**
 * `body` with each id or key written as people name it: the printed number, else the title, cut
 * short; `a record` where these readers may not be told, or there is none. A title the agent set
 * beside its id is said once; one of a thing they can't be told of, not at all. Code, links,
 * addresses and anything Avalon can't call its own (`COVID-19`) stay as written.
 */
export function writeRefs(
  body: string,
  refs: Pick<Refs, "named" | "nouns"> & Partial<Pick<Refs, "hidden">>,
  options: {
    /** The owner level reads it alone, so an id that names nothing is only a record long gone. */
    readonly owner?: boolean;
    /** Leaves out an id in brackets after words, `Logo files (tasks:4)`, as a page does. */
    readonly onPage?: boolean;
    /** The ids of everything this is read with, where a title here may be of an id there. */
    readonly beside?: ReadonlySet<string>;
  } = {},
): { readonly body: string; readonly names: ReadonlyArray<NamedKey> } {
  const onPage = options.onPage === true;
  const tokens = avalonRefsIn(body);
  const about = options.beside ?? new Set(tokens.map((one) => one.token));
  const titles = titlePlaces(
    body,
    new Map([...(refs.hidden ?? [])].filter(([token]) => about.has(token))),
    onPage,
  );
  const places = [...tokens.map((one) => ({ ...one, title: false as const })), ...titles].sort(
    (a, b) => a.at - b.at || b.end - a.end,
  );
  const all: Array<Written> = [];
  for (const { at, end, token, title } of places) {
    const ref = refs.named.get(token);
    const noun = refs.nouns.get(token);
    const last = all.at(-1);
    const taken = last?.to ?? 0;
    if ((ref === undefined && noun === undefined) || at < taken) continue;
    // A printed number that looks like a key is already what people call it.
    if (ref?.name.toLowerCase() === token.toLowerCase()) continue;
    const after = body.slice(end);
    const same = last?.token === token ? last : undefined;
    const bracket =
      title || body[at - 1] !== "(" || body[end] !== ")"
        ? undefined
        : /\s?\($/u.exec(body.slice(0, at))!;
    const aside = bracket?.index;
    if (ref === undefined) {
      const as = { noun: noun! };
      if (title) {
        const gap =
          same === undefined
            ? null
            : /^(?:, | \(|:? | [–-] )(["“]?)$/u.exec(body.slice(same.to, at));
        if (same === undefined || gap === null) {
          all.push({ token, from: at, to: end, as });
          continue;
        }
        const close = `${QUOTES[gap[1]!] ?? ""}${gap[0].startsWith(" (") ? ")" : ""}`;
        same.to = end + (after.startsWith(close) ? close.length : 0);
        continue;
      }
      if (aside !== undefined) {
        // Quoted or bold words before it go whoever it is, so they never tell a real id from none.
        const wrapped = options.owner === true ? null : TITLE_BEFORE.exec(body.slice(0, aside));
        if (
          wrapped !== null &&
          wrapped.index >= (same === undefined ? taken : (all.at(-2)?.to ?? 0))
        ) {
          if (same !== undefined && same.from >= wrapped.index) all.pop();
          all.push({ token, from: wrapped.index, to: end + 1, as });
          continue;
        }
        if (same !== undefined && same.to === aside) {
          same.to = end + 1;
          continue;
        }
        const word = onPage ? null : /\S+$/u.exec(body.slice(0, aside));
        if (onPage || (word !== null && word.index >= taken)) {
          const from = word?.index ?? aside;
          all.push({ token, from, to: end + 1, as: { words: word?.[0] ?? "" } });
          continue;
        }
      }
      if (same !== undefined && /^(?:[,:]? | [–-] )$/u.test(body.slice(same.to, at))) {
        same.to = end;
        continue;
      }
      const beside = options.owner === true ? null : TITLE_AFTER.exec(after);
      all.push({ token, from: at, to: end + (beside?.[0].length ?? 0), as });
      continue;
    }
    if (aside !== undefined && onPage) {
      all.push({ token, from: aside, to: end + 1, as: { words: "" } });
      continue;
    }
    const { name, label } = ref;
    const short = (written: string) => (name.length > AVALON_LABEL_MAX ? label : written);
    const follows = titleAfter(after, name);
    if (follows !== undefined) {
      const { open, close, written } = follows;
      all.push({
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
        all.push({ token, from, to: end + 1, as: { text: short(written), open: "", close } });
        continue;
      }
    }
    all.push({ token, from: at, to: end, as: { text: label, open: "", close: "" } });
  }
  let out = "";
  let read = 0;
  const names: Array<NamedKey> = [];
  for (const { token, from, to, as } of all) {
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

/** Texts one person reads together, each as `writeRefs` writes it for these people. */
const togetherFor = Effect.fn("AvalonRefNames.togetherFor")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  texts: ReadonlyArray<string>,
) {
  const tokens = texts.flatMap(avalonRefsIn);
  const readers = yield* readersOf(orgId, people);
  const refs = yield* refsFor(orgId, readers, tokens);
  const owner = readers.viewer._tag === "ownerLevel";
  const beside = new Set(tokens.map((one) => one.token));
  return {
    refs,
    tokens,
    write: (text: string) => writeRefs(text, refs, { owner, beside }).body,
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
  const names = [...new Map(tokens.map((one) => [one.token, one])).keys()].flatMap(
    (token): ReadonlyArray<NamedKey> => {
      const ref = refs.named.get(token);
      if (ref !== undefined) return [{ text: ref.label, key: ref.key, card: true }];
      return refs.nouns.has(token) ? [{ text: token, key: token, card: true, hidden: true }] : [];
    },
  );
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
    names: [...(yield* withCurrentKeys(orgId, names)), ...fields],
  };
});

/** Keeps what a posted card names, for who may still read it and what its fields send back. */
export const keepCardNames = Effect.fn("AvalonRefNames.keepCardNames")(function* (
  orgId: AvalonOrgId,
  messageId: string,
  names: ReadonlyArray<NamedKey>,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = ((yield* namesOf(orgId, [messageId])).get(messageId) ?? []).filter(
    (one) => one.card !== true,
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

/** Whether a card names something this person could open when it was posted and can't now. */
export const cardNamesShut = Effect.fn("AvalonRefNames.cardNamesShut")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  widgetId: string,
  except?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [card] = yield* sql<{ names: string }>`SELECT n.names_json AS names FROM avalon_widgets w
    JOIN avalon_message_names n ON n.org_id = w.org_id AND n.message_id = w.message_id
    WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId}`;
  if (card === undefined) return false;
  const names = Option.getOrElse(decodeNames(card.names), (): ReadonlyArray<NamedKey> => []);
  const tokens = names.flatMap((one) =>
    one.card === true && one.hidden !== true && one.field === undefined && one.key !== except
      ? avalonRefsIn(one.key)
      : [],
  );
  if (tokens.length === 0) return false;
  const { hidden } = yield* refsFor(orgId, yield* readersOf(orgId, [personId]), tokens);
  // One deleted since names nothing any more: only what is there and closed to them counts.
  return hidden.size > 0;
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
  const { named, nouns, hidden } = yield* refsFor(orgId, readers, tokens);
  const refs = {
    nouns,
    hidden: new Map([...hidden].map(([token, titles]) => [token, titles.map(escapeHtml)])),
    named: new Map(
      [...named].map(([token, ref]) => [
        token,
        { ...ref, name: escapeHtml(ref.name), label: escapeHtml(ref.label) },
      ]),
    ),
  };
  const owner = readers.viewer._tag === "ownerLevel";
  const beside = new Set(tokens.map((one) => one.token));
  return eachHtmlText(html, (text) => writeRefs(text, refs, { owner, onPage: true, beside }).body);
});
