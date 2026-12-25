import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { starterSources, textsBefore } from "../starters/starters.ts";
import type { ReadyNote, Source, SpaceNote, SpaceVersion } from "../types.ts";
import { apartFrom, at as partIn, partsApart, read, same } from "./newerJoin.ts";

/** The ready-made text a version goes by, and whether some of a newer one was left out of it. */
export type GoesBy = {
  readonly text: string;
  readonly part?: true;
  /** Nobody wrote it down and none is the same, so it is only the likeliest. */
  readonly isGuess?: true;
};

/** What a version put live says of the ready-made text it goes by. */
const readyNote = (body: string, { text, part }: GoesBy): ReadyNote => ({
  ...(text === body ? {} : { text }),
  ...(part ? { part } : {}),
});

const nearest = new Map<string, string | undefined>();
/**
 * The shipped text a version most likely began as: of those with all their kinds, steps, moves and
 * fields still in it, the one fewest parts of which are different. Whatever differs is theirs, so a
 * wrong one keeps too much or offers again what they took out. Of two as near, the older does the latter.
 */
const beganAs = Effect.fnUntraced(function* (
  space: string,
  body: string,
): Effect.fn.Return<GoesBy | undefined> {
  const texts = textsBefore(space);
  if (texts.includes(body)) return { text: body };
  if (!nearest.has(body)) {
    const tree = read(body);
    let best: { readonly text: string; readonly apart: number } | undefined;
    for (const text of texts) {
      yield* Effect.yieldNow;
      const apart = apartFrom(text, tree);
      if (apart !== undefined && (best === undefined || apart < best.apart)) best = { text, apart };
    }
    nearest.set(body, best?.text);
  }
  const text = nearest.get(body);
  return text === undefined ? undefined : { text, isGuess: true };
});
/**
 * Places where this text and a newer one that shipped differ, when theirs may have begun with that one:
 * it holds all of it, and says at least one of them its way. Where theirs is as here, they may have put
 * this back themselves.
 */
export const mayHaveBegunAs = (
  space: string,
  text: string,
  body: string,
): ReadonlyArray<ReadonlyArray<string>> => {
  const texts = textsBefore(space);
  const [older, theirs] = [read(text), read(body)];
  return texts.slice(texts.indexOf(text) + 1, -1).flatMap((one) => {
    if (apartFrom(one, theirs) === undefined) return [];
    const newer = read(one);
    const apart = partsApart(older, newer);
    return apart.some((path) => same(partIn(theirs, path), partIn(newer, path))) ? apart : [];
  });
};

/**
 * The ready-made text this version goes by: its own word for it, or that of the version it came from.
 * Where none says, what the first of them most likely began as. Undefined for a Space of their own.
 */
export const goesByOf = Effect.fn("SpaceNewer.goesBy")(function* (
  space: string,
  versions: ReadonlyArray<SpaceVersion>,
  version: number,
): Effect.fn.Return<GoesBy | undefined> {
  let first: SpaceVersion | undefined;
  for (let at = version; at > 0;) {
    const one = versions.find((had) => had.version === at);
    if (one?.ready !== undefined)
      return { text: one.ready.text ?? one.body, ...(one.ready.part ? { part: true } : {}) };
    first = one ?? first;
    at = one?.backTo !== undefined && one.backTo < at ? one.backTo : at - 1;
  }
  return first && (yield* beganAs(space, first.body));
});

/**
 * The notes of a publish, with the ready-made text each new version goes by. One that goes back goes
 * by the text of the version it leaves, so an update that was undone isn't offered again.
 */
export const withReady = Effect.fn("SpaceNewer.withReady")(function* (
  notes: ReadonlyArray<SpaceNote>,
  sources: ReadonlyArray<Source>,
  live: ReadonlyArray<Source>,
  draft: {
    readonly space: string;
    readonly ready?: GoesBy | undefined;
    readonly back?: number | undefined;
  },
  /** Those of the draft's Space so far. */
  versions: ReadonlyArray<SpaceVersion>,
): Effect.fn.Return<ReadonlyArray<SpaceNote>> {
  const ours = starterSources();
  const was = live.find((one) => one.space === draft.space);
  const had = was && (yield* goesByOf(draft.space, versions, was.version));
  const then = draft.back === undefined ? had : yield* goesByOf(draft.space, versions, draft.back);
  const out = [...notes];
  for (const { space, version, body } of sources) {
    if (live.some((one) => one.space === space && one.version === version)) continue;
    const isOurs = ours.some((one) => one.space === space && one.body === body);
    const isDrafts = space === draft.space;
    const own = draft.back === undefined ? draft.ready : had;
    const goesBy = isDrafts && own ? own : isOurs && { text: body };
    const isKnown = isDrafts && goesBy && then?.text === goesBy.text && then.part === goesBy.part;
    if (!goesBy || isKnown) continue;
    const ready = readyNote(body, goesBy);
    const at = out.findIndex(
      (one) => one.space === space && (one.did === "published" || one.did === "asleep"),
    );
    const said = out[at];
    if (said?.did === "published") out[at] = { ...said, ready };
    else if (said?.did === "asleep") out[at] = { ...said, version, ready };
    else if (at < 0) out.push({ did: "published", space, version, said: [], ready });
  }
  return out;
});

/** Putting an offer away is personal. Advancing the shared ready note would also take it out of Versions. */
export const sqlOffers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_offers_closed (
    org_id TEXT NOT NULL, person_id TEXT NOT NULL, space TEXT NOT NULL, revision TEXT NOT NULL,
    PRIMARY KEY (org_id, person_id, space, revision)
  ) STRICT, WITHOUT ROWID`;
  return {
    closed: Effect.fn("SpaceNewer.closed")(function* (
      org: string,
      person: string,
      space: string,
      revision: string,
    ) {
      const rows = yield* sql`SELECT 1 FROM avalon_engine_offers_closed
        WHERE org_id = ${org} AND person_id = ${person} AND space = ${space} AND revision = ${revision}`;
      return rows.length > 0;
    }),
    close: Effect.fn("SpaceNewer.close")(function* (
      org: string,
      person: string,
      space: string,
      revision: string,
    ) {
      yield* sql`INSERT OR IGNORE INTO avalon_engine_offers_closed (org_id, person_id, space, revision)
        VALUES (${org}, ${person}, ${space}, ${revision})`;
    }),
  };
});
