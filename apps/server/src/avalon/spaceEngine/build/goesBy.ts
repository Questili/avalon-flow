import * as Effect from "effect/Effect";

import { starterSources, textsBefore } from "../starters/starters.ts";
import type { ReadyNote, Source, SpaceNote, SpaceVersion } from "../types.ts";
import { apartFrom, partsApart, read } from "./newerJoin.ts";

/** The ready-made text a version goes by, and whether some of a newer one was left out of it. */
export type GoesBy = {
  readonly text: string;
  readonly part?: true;
  /** Nobody wrote it down and none is the same, so it is only the likeliest. */
  readonly isGuess?: true;
};

/** What a version put live says of the ready-made text it goes by. */
export const readyNote = (body: string, { text, part }: GoesBy): ReadyNote => ({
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
 * Places where a newer text that shipped says something else than this one. Where theirs is as here,
 * they may have begun with that one and put this back themselves.
 */
export const saidOtherwise = (
  space: string,
  text: string,
): ReadonlyArray<ReadonlyArray<string>> => {
  const texts = textsBefore(space);
  const tree = read(text);
  return texts.slice(texts.indexOf(text) + 1, -1).flatMap((one) => partsApart(tree, read(one)));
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

/** The notes of a publish, with the ready-made text each new version goes by. */
export const withReady = Effect.fn("SpaceNewer.withReady")(function* (
  notes: ReadonlyArray<SpaceNote>,
  sources: ReadonlyArray<Source>,
  live: ReadonlyArray<Source>,
  draft: { readonly space: string; readonly ready?: GoesBy | undefined },
  /** Those of the draft's Space so far. */
  versions: ReadonlyArray<SpaceVersion>,
): Effect.fn.Return<ReadonlyArray<SpaceNote>> {
  const ours = starterSources();
  const was = live.find((one) => one.space === draft.space);
  const had = was && (yield* goesByOf(draft.space, versions, was.version));
  const out = [...notes];
  for (const { space, version, body } of sources) {
    if (live.some((one) => one.space === space && one.version === version)) continue;
    const isOurs = ours.some((one) => one.space === space && one.body === body);
    const goesBy = space === draft.space && draft.ready ? draft.ready : isOurs && { text: body };
    const isKnown =
      space === draft.space && goesBy && had?.text === goesBy.text && had.part === goesBy.part;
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
