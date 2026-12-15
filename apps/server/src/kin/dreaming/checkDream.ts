import type { KinOrgId, MemoryTrust } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  isAllowedMemoryPath as isCheckoutPath,
  isMemoryItemPath as isItemPath,
} from "../storage/ScopedMarkdownMemory.ts";
import { changedKeys, parseFrontMatter } from "../memory/frontMatter.ts";
import { quoteMatches } from "../memory/keeping.ts";
import { kinShapeFailure } from "../memory/lint.ts";
import { withAttribution, withLabel, withRecordedAt } from "./labels.ts";
import type { MaterialEntry } from "./material.ts";

const Sources = Schema.Array(Schema.String).check(Schema.isMinLength(1));
const Id = Schema.String.check(Schema.isNonEmpty());

/** The dream's account of its work. Written by the model; trusted only after `checkDream`. */
export const DreamJson = Schema.Struct({
  changes: Schema.Array(Schema.Struct({ path: Schema.String, sources: Sources })),
  merges: Schema.Array(
    Schema.Struct({
      into: Id,
      from: Schema.Array(Id).check(Schema.isMinLength(1)),
      sources: Sources,
    }),
  ),
  supersessions: Schema.Array(
    Schema.Struct({
      id: Id,
      invalid_at: Schema.NullOr(Schema.String),
      superseded_by: Schema.NullOr(Id),
      sources: Sources,
    }),
  ),
  contradictions: Schema.Array(
    Schema.Struct({
      items: Schema.Array(Id).check(Schema.isMinLength(1)),
      summary: Schema.String,
      sources: Sources,
      resolution: Schema.optional(Schema.String),
      question: Schema.optional(Schema.String),
    }),
  ),
});
export type DreamJson = typeof DreamJson.Type;
const decodeDream = Schema.decodeUnknownEffect(Schema.fromJsonString(DreamJson));
const EDIT_QUOTE = "an item from an edit quotes only what the person typed in it";
const EDIT_BODY = "an item from an edit uses only its quote as the body";
export const DREAM_LEFT_OUT_PREFIX = "Left out ";
/** Content-free stub placed at each held-back path in a dream checkout. */
export const HELD_BACK_STUB = "held back, do not edit\n";
const rank = (trust: MemoryTrust) => ["external", "agent", "member", "owner"].indexOf(trust);
/**
 * The code checks a dream must pass before anything is committed. `base` is the checkout as the
 * model was shown it, `stored` the same files as they are on the branch, never shown to it;
 * `tree` is what the model left in its checkout; `special` lists paths that were not regular
 * files. `changes` is what to write, and `committed` every file as the branch will hold it.
 */
export const checkDream = Effect.fn("DreamRunner.check")(function* (input: {
  readonly orgId: KinOrgId;
  readonly base: ReadonlyMap<string, string>;
  readonly stored: ReadonlyMap<string, string>;
  readonly tree: ReadonlyMap<string, string>;
  readonly special: ReadonlyArray<string>;
  readonly dreamJson: string | undefined;
  readonly material: ReadonlyArray<MaterialEntry>;
  readonly requireResolutions: boolean;
  /** Stored paths held back from this dream (content-free stub or stripped journal in `base`). */
  readonly heldBack?: ReadonlySet<string>;
}) {
  const failures: Array<string> = [];
  const changes = new Map<string, string>();
  const isHeldBack = (path: string) =>
    input.heldBack?.has(path) === true || (input.stored.has(path) && !input.base.has(path));
  const dropped = new Map<string, string>();
  for (const path of input.special) failures.push(`${path} is not a regular file`);
  for (const path of input.base.keys())
    if (!input.tree.has(path)) {
      if (isHeldBack(path)) dropped.set(path, "held back from this dream");
      else failures.push(`${path} was deleted`);
    }
  for (const [path, text] of input.tree) if (input.base.get(path) !== text) changes.set(path, text);

  const dream =
    input.dreamJson === undefined
      ? undefined
      : yield* decodeDream(input.dreamJson).pipe(Effect.option);
  if (dream === undefined || dream._tag === "None")
    failures.push("dream.json is missing or invalid");
  const report = dream?._tag === "Some" ? dream.value : undefined;
  const material = new Map(input.material.map((entry) => [entry.ref, entry]));
  const people = new Set(
    input.material.flatMap((entry) => (entry.trust === "agent" ? [] : [entry.saidBy])),
  );
  const listed = new Map(report?.changes.map((change) => [change.path, change.sources]));
  /** New items refused only for their edit quote or body, by path: candidates to leave out. */
  const untyped = new Map<string, { readonly id: string; readonly reason: string }>();

  for (const [path, text] of changes) {
    if (path === "rules.md") {
      failures.push("rules.md changed");
      continue;
    }
    if (path === "INDEX.md") {
      failures.push("INDEX.md is built by code");
      continue;
    }
    if (!isCheckoutPath(path) || kinShapeFailure(path) !== undefined) {
      failures.push(`${path} is outside item files and journal/`);
      continue;
    }
    if (isHeldBack(path)) {
      dropped.set(path, "held back from this dream");
      changes.delete(path);
      continue;
    }
    const cited = listed.get(path);
    if (report !== undefined && cited === undefined)
      failures.push(`${path} is not listed in dream.json`);
    if (!isItemPath(path)) continue;
    const parsed = yield* parseFrontMatter(input.orgId, path, text).pipe(Effect.result);
    if (parsed._tag === "Failure") {
      failures.push(`${path} does not parse: ${parsed.failure.reason}`);
      continue;
    }
    const fm = parsed.success.frontMatter;
    // `keepLabels` settles the label after this check, so either one must be writable.
    if (withLabel(text, true) === undefined || withLabel(text, false) === undefined)
      failures.push(`${path} can't be labelled as it is formatted`);
    const folder = fm.kind === "person" ? "people" : `${fm.kind}s`;
    if (!path.startsWith(`${folder}/`))
      failures.push(`${path} kind ${fm.kind} is in the wrong folder`);
    const before = input.base.get(path);
    const previous =
      before === undefined
        ? undefined
        : yield* parseFrontMatter(input.orgId, path, before).pipe(Effect.option);
    const earlier = previous?._tag === "Some" ? previous.value.frontMatter : undefined;
    // What a teammate's chat left stays theirs as written, and only the owner clears an item.
    if (earlier?.shared_from !== undefined || fm.shared_from !== undefined)
      failures.push(`${path} came from a chat other people read and is not a dream's to change`);
    if (
      earlier?.shared_by?.person !== fm.shared_by?.person ||
      earlier?.shared_by?.at !== fm.shared_by?.at
    )
      failures.push(`${path} changes who let the team know it`);
    // What a person stated stays exactly as stored until a person changes it. The dream may
    // only label it, and `keepLabels` decides that label; its own copy is never written back.
    if (earlier !== undefined && (earlier.trust === "owner" || earlier.trust === "member")) {
      const changed = changedKeys(earlier, fm).filter((key) => key !== "sensitive");
      if (previous?._tag === "Some" && previous.value.body !== parsed.success.body)
        changed.push("body");
      for (const field of changed)
        failures.push(`${path} holds what a person stated, so a dream may not change its ${field}`);
      const stored = input.stored.get(path);
      if (changed.length > 0 || stored === undefined) continue;
      if (fm.sensitive === undefined || fm.sensitive === earlier.sensitive) changes.delete(path);
      else {
        const labelled = withLabel(stored, fm.sensitive);
        if (labelled === undefined) failures.push(`${path} can't be labelled as it is formatted`);
        else changes.set(path, labelled);
      }
      continue;
    }
    const kept =
      previous?._tag === "Some" &&
      previous.value.frontMatter.trust === fm.trust &&
      previous.value.frontMatter.said_by === fm.said_by &&
      previous.value.frontMatter.source === fm.source;
    if (kept) {
      if (earlier?.quote !== fm.quote) failures.push(`${path} changes its quote`);
      continue;
    }
    const author = material.get(fm.source);
    if (author === undefined) {
      failures.push(`${path} source ${fm.source} is not in the material`);
      continue;
    }
    // What a dream makes from memory is its own conclusion, whoever said the item it cites.
    if (author.kind === "item") {
      if (
        author.saidBy !== fm.said_by ||
        rank(fm.trust) > Math.min(rank(author.trust), rank("agent"))
      )
        failures.push(
          `${path} claims ${fm.trust} from ${fm.source}; what is made from a memory item is at most agent`,
        );
      if (fm.quote !== undefined)
        failures.push(
          `${path} quote: an item made from a memory item is the agent's own and carries no quote`,
        );
      continue;
    }
    // Rule 1c's draft preference cites multiple edits by the same person.
    if (author.kind === "edit") {
      const sameAuthor = author.trust === fm.trust && author.saidBy === fm.said_by;
      if (!sameAuthor)
        failures.push(
          `${path} claims ${fm.trust} from ${fm.said_by}; the source was ${author.trust} from ${author.saidBy}`,
        );
      const quote = fm.quote;
      const typed =
        quote === undefined
          ? fm.kind === "person" &&
            cited?.includes(author.ref) === true &&
            cited.some((ref) => {
              const edit = material.get(ref);
              return (
                ref !== author.ref &&
                edit?.kind === "edit" &&
                edit.saidBy === author.saidBy &&
                edit.trust === author.trust
              );
            })
          : (author.changed ?? []).some((part) => quoteMatches(quote, part.now));
      if (!typed) {
        failures.push(`${path} quote: ${EDIT_QUOTE}`);
        untyped.set(path, { id: fm.id, reason: EDIT_QUOTE });
      } else if (sameAuthor && quote !== undefined) {
        if (parsed.success.body.trim() !== quote.trim()) {
          failures.push(`${path} body: ${EDIT_BODY}`);
          untyped.set(path, { id: fm.id, reason: EDIT_BODY });
          continue;
        }
        const dated = withRecordedAt(text, author.at);
        if (dated === undefined) failures.push(`${path} can't be dated as it is formatted`);
        else changes.set(path, dated);
      }
      continue;
    }
    // Never allow escalating trust above the source or attributing to a different person.
    const personTrust = fm.trust === "owner" || fm.trust === "member";
    if (
      rank(fm.trust) > rank(author.trust) ||
      (personTrust && fm.said_by !== author.saidBy) ||
      (!personTrust && fm.said_by !== author.saidBy && people.has(fm.said_by))
    ) {
      failures.push(
        `${path} claims ${fm.trust} from ${fm.said_by}; the source was ${author.trust} from ${author.saidBy}`,
      );
      continue;
    }
    // Same honest attribution rule as agent writes: never refuse for quote rules; without a
    // matching quote from the cited message, store as the dream's own note (trust agent) and
    // drop any unverified quote string.
    if (fm.kind !== "deferral") {
      const verifiedQuote = quoteMatches(fm.quote, author.text);
      const downgraded = personTrust && !verifiedQuote;
      const dropQuote = fm.quote !== undefined && !verifiedQuote;
      const needsDreamAuthor =
        downgraded ||
        (fm.trust === "agent" &&
          (author.trust === "owner" || author.trust === "member") &&
          people.has(fm.said_by));
      if (downgraded || dropQuote || needsDreamAuthor) {
        const attributed = withAttribution(text, {
          ...(downgraded ? { trust: "agent" } : {}),
          ...(needsDreamAuthor ? { saidBy: "kin-dream" } : {}),
          ...(dropQuote ? { dropQuote: true } : {}),
        });
        if (attributed === undefined)
          failures.push(`${path} can't be attributed as it is formatted`);
        else changes.set(path, attributed);
      }
    }
  }

  // Two files with one id leave neither readable by it, so no file may take an id another holds.
  // Read as `Memory` reads items, over the whole result, so file order decides nothing.
  const idOf = Effect.fnUntraced(function* (path: string, text: string | undefined) {
    if (text === undefined || !isItemPath(path)) return undefined;
    const item = yield* parseFrontMatter(input.orgId, path, text, false, true).pipe(Effect.option);
    return item._tag === "Some" ? item.value.frontMatter.id : undefined;
  });
  const holders = new Map<
    string,
    Array<{ readonly path: string; readonly kept: boolean; readonly heldBack: boolean }>
  >();
  for (const [path, text] of input.stored) {
    if (!isHeldBack(path)) continue;
    const id = yield* idOf(path, text);
    if (id !== undefined) holders.set(id, [{ path, kept: true, heldBack: true }]);
  }
  for (const [path, text] of input.tree) {
    if (isHeldBack(path)) continue;
    const id = yield* idOf(path, text);
    if (id === undefined) continue;
    const kept = (yield* idOf(path, input.base.get(path))) === id;
    holders.set(id, [...(holders.get(id) ?? []), { path, kept, heldBack: false }]);
  }
  for (const held of holders.values()) {
    if (held.length < 2) continue;
    const clashesHeldBack = held.some((file) => file.heldBack);
    for (const taker of held.filter((file) => !file.kept)) {
      if (clashesHeldBack && isItemPath(taker.path)) {
        changes.delete(taker.path);
        dropped.set(taker.path, "takes the id of a held-back item");
        for (let i = failures.length - 1; i >= 0; i--)
          if (failures[i]!.startsWith(`${taker.path} `)) failures.splice(i, 1);
      } else {
        failures.push(
          `${taker.path} takes the id of ${held.find((file) => file.path !== taker.path)!.path}`,
        );
      }
    }
  }

  if (report !== undefined) {
    const refs = [
      ...report.changes
        .filter((entry) => !dropped.has(entry.path))
        .flatMap((entry) => entry.sources),
      ...report.merges.flatMap((entry) => entry.sources),
      ...report.supersessions.flatMap((entry) => entry.sources),
      ...report.contradictions.flatMap((entry) => entry.sources),
    ];
    for (const ref of new Set(refs))
      if (!material.has(ref)) failures.push(`source ${ref} is not in the material`);
    if (input.requireResolutions)
      for (const [index, contradiction] of report.contradictions.entries())
        if (!contradiction.resolution && !contradiction.question)
          failures.push(`contradiction ${index + 1} has no resolution or question`);
  }
  // A new item whose only fault is its edit quote or body costs that item, not the night, when
  // nothing else in the night names it. Anything else still fails the night.
  const named = new Set([
    ...(report?.merges.flatMap((entry) => [entry.into, ...entry.from]) ?? []),
    ...(report?.supersessions.flatMap((entry) => [entry.id, entry.superseded_by ?? ""]) ?? []),
    ...(report?.contradictions.flatMap((entry) => entry.items) ?? []),
  ]);
  for (const [path, { id, reason }] of untyped) {
    if (dropped.has(path)) continue;
    const own = failures.filter((line) => line.startsWith(`${path} `));
    if (
      input.base.has(path) ||
      input.stored.has(path) ||
      own.length !== 1 ||
      named.has(id) ||
      [...changes].some(([other, text]) => other !== path && text.includes(id))
    )
      continue;
    failures.splice(failures.indexOf(own[0]!), 1);
    changes.delete(path);
    dropped.set(path, reason);
  }
  const committed = new Map<string, string>();
  for (const [path, text] of input.stored) if (isHeldBack(path)) committed.set(path, text);
  for (const path of input.tree.keys()) {
    if (isHeldBack(path)) continue;
    if (dropped.has(path)) {
      const prior = input.stored.get(path);
      if (prior !== undefined) committed.set(path, prior);
      continue;
    }
    committed.set(path, changes.get(path) ?? input.stored.get(path) ?? input.tree.get(path)!);
  }
  const reported =
    report === undefined
      ? undefined
      : { ...report, changes: report.changes.filter((change) => !dropped.has(change.path)) };
  const leftOut = [...dropped].map(
    ([path, reason]) => `${DREAM_LEFT_OUT_PREFIX}${path}: ${reason}`,
  );
  return { failures, changes, committed, dream: reported, leftOut };
});
