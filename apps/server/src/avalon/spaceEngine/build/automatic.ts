import { avalonStarterUpdates } from "@t3tools/shared/avalonStarterUpdates";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { shortHash } from "../../shortHash.ts";
import { wordsInUse } from "../adjust/renames.ts";
import { asMet, awakeSources } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { Def } from "../lang.ts";
import { starterSources, textsBefore } from "../starters/starters.ts";
import { isTree, treeOf } from "./body.ts";
import type { Asker, BuildDeps } from "./build.ts";
import { defsOf } from "./whole.ts";

const entries = <A>(items: Record<string, A> | undefined, read: (item: A) => unknown) =>
  Object.entries(items ?? {}).map(([key, value]) => [key, read(value)]);

const unlabelled = (item: object) => {
  const { words: _words, ...rest } = treeOf(item);
  return rest;
};
const unsaid = (item: unknown) => {
  const { say: _say, ...rest } = treeOf(item);
  return rest;
};

// Order matters: the first stage, the first choice and the first page can all be defaults.
// Ignore labels only where the language defines them, never a field or role named "words".
const workings = ({ examples: _examples, icon: _icon, kinds, figures, screens, ...rest }: Def) =>
  JSON.stringify({
    rest,
    kinds: entries(kinds, ({ words: _words, fields, moves, stages, unique, only_if, ...kind }) => ({
      kind,
      fields: entries(fields, unlabelled),
      moves: entries(moves, unlabelled),
      stages: entries(stages, unlabelled),
      unique: unique && !Array.isArray(unique) ? unsaid(unique) : unique,
      only_if:
        only_if && typeof only_if.is !== "string" ? entries(treeOf(only_if), unsaid) : only_if,
    })),
    figures: entries(figures, (one) => (typeof one === "string" ? { is: one } : unlabelled(one))),
    screens: entries(screens, (blocks) => {
      const first = Object.values(blocks ?? {}).find((one) => isTree(one) && one.list);
      return entries(blocks ?? {}, (block) => {
        if (!isTree(block)) return block;
        const { words: _words, record, instead_of, ...layout } = block;
        // A retired tab hint has no effect when the first list already leads the row.
        const tab =
          blocks?.of === undefined && treeOf(first).instead_of === undefined
            ? undefined
            : instead_of;
        return { layout, tab, record: Array.isArray(record) ? true : record };
      });
    }),
  });

export const harmless = (before: Def, after: Def) => {
  if (before.automations || workings(before) !== workings(after)) return false;
  // A record can show another of its already readable fields, never hide an old one.
  for (const [page, blocks] of Object.entries(before.screens ?? {})) {
    for (const [id, block] of Object.entries(blocks ?? {})) {
      const old = treeOf(block).record;
      if (!Array.isArray(old)) continue;
      const next = treeOf(after.screens?.[page]?.[id]).record;
      if (
        !Array.isArray(next) ||
        (old.length === 0 && next.length > 0) ||
        old.some((name) => !next.includes(name))
      )
        return false;
    }
  }
  return true;
};

export const wasShipped = (space: string, body: string) => {
  const revision = shortHash(body, 16);
  return (
    textsBefore(space).includes(body) ||
    avalonStarterUpdates[space]?.slice(1).some(([id]) => id === revision)
  );
};

export const updateStarters = Effect.fn("SpaceBuild.updateStarters")(function* (
  { orgId, personId }: Asker,
  { store, drafts, check, goingBacks }: BuildDeps,
  changing: (space: string) => boolean,
) {
  let company = yield* store.company(orgId);
  for (const { space, body } of starterSources()) {
    const live = awakeSources(company).find((source) => source.space === space);
    if (!live || live.body === body || company.paused.has(space)) continue;
    const versions = yield* store.versions(orgId, space);
    const current = versions.find((one) => one.version === live.version);
    if (!current || current.backTo !== undefined) continue;
    // A rolled-back host must not treat a future release as an old one. Never infer a baseline.
    if (!current.ready && current.version !== 1) continue;
    if (current.ready?.part || current.ready?.text !== undefined) continue;
    if (!wasShipped(space, live.body)) continue;
    const next = { space, body, version: live.version + 1 };
    const before = defsOf([live]).get(space);
    const after = defsOf([next]).get(space);
    if (!before || !after || !harmless(before, after)) continue;
    // Words people already read on their records are an owner's to change, so it is offered instead.
    const sources = company.sources.map((one) => (one.space === space ? next : one));
    const words = yield* wordsInUse({
      store,
      orgId,
      who: { id: personId, owner: true, roles: [] },
      before: company.c.def,
      after: asMet(compileSources(sources, true).c, company.asleep, company.details).def,
    });
    if (words.renames.length > 0) continue;
    const pending = yield* drafts.get(orgId, space);
    if (pending && pending.body !== live.body) continue;
    const last = yield* check(
      { sources, before: company.sources, depth: "full", written: [space] },
      orgId,
    ).pipe(Stream.runLast);
    if (
      Option.isNone(last) ||
      last.value._tag !== "finished" ||
      last.value.report.result !== "passed"
    )
      continue;
    if (
      changing(space) ||
      (yield* goingBacks?.last(orgId, space) ?? Effect.undefined)?.over === live.version
    )
      continue;
    yield* store.publish(orgId, {
      sources,
      over: company.definition,
      checkId: last.value.checkId,
      by: personId,
      holds: true,
      notes: [
        {
          did: "published",
          space,
          version: next.version,
          said: ["Updated automatically."],
          ready: { automatic: true },
        },
      ],
    });
    company = yield* store.company(orgId);
  }
});
