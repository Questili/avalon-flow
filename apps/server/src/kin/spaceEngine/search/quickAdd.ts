import {
  KIN_DEFAULT_HOME_CURRENCY,
  type KinEngineDoable,
  type KinEngineFormField,
  type KinEngineQuickAddInput,
  type KinEngineQuickAddOption,
  type KinEngineQuickAddResult,
  type KinEngineRow,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { kindOfId } from "../engine.ts";
import { outlinesFor } from "../service/compose.ts";
import type { Drawing } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import {
  addDoable,
  cellOf,
  mentioned,
  standing,
  titleOf,
  typeIn,
  type Lookup,
} from "../service/shapes.ts";
import { kindWords } from "../service/words.ts";
import { openViewer } from "../store/viewer.ts";
import type { RawRow } from "../types.ts";

/**
 * Every kind this person may add across live, unpaused Spaces, with links pre-filled from the
 * page and record they are on (E15). Nothing hidden is ever filled in or named.
 */
export const drawQuickAdd = Effect.fn("SpaceSearch.drawQuickAdd")(function* (
  drawing: Drawing,
  input: Omit<KinEngineQuickAddInput, "orgId">,
) {
  const company = yield* drawing.store.company(drawing.org);
  const { c } = company;
  const outlines = outlinesFor(company);
  const rights = rightsOf(c, drawing.who);

  const about: RawRow | undefined =
    input.record === undefined
      ? undefined
      : yield* drawing.store.record(drawing.org, drawing.who, input.record);

  // Collect single-link ids from `about`'s viewer-readable cells so adding from a child record
  // also pre-fills its openable parent link.
  const contextByKind = new Map<string, string>();
  const lookupIds = new Set<string>();
  if (about !== undefined) {
    contextByKind.set(about.kind, about.id);
    lookupIds.add(about.id);
    const aboutKind = c.kinds[about.kind];
    if (aboutKind !== undefined) {
      for (const [fieldName, value] of Object.entries(about.cells)) {
        const ty = typeIn(aboutKind, fieldName);
        if (ty?.t !== "link" || typeof value !== "string" || value === "") continue;
        const targetKind = kindOfId(value);
        if (!contextByKind.has(targetKind)) contextByKind.set(targetKind, value);
        lookupIds.add(value);
      }
    }
  }

  const viewer = yield* openViewer(drawing, company);
  const { records, people: named, files: held } = mentioned(c, about === undefined ? [] : [about]);
  const [openTitles, people, files] = yield* Effect.all([
    viewer.titles([...lookupIds, ...records]),
    drawing.people([...named, drawing.who.id]),
    drawing.store.files(drawing.org, [...held]),
  ]);

  const home = drawing.home ?? KIN_DEFAULT_HOME_CURRENCY;
  const baseLookup: Lookup = { titles: openTitles, people, files, home };
  const aboutTitle = about === undefined ? undefined : titleOf(c, about, baseLookup);
  const titles = new Map<string, string>(openTitles);
  if (about !== undefined && aboutTitle !== undefined) titles.set(about.id, aboutTitle);
  const lookup: Lookup = { titles, people, files, home };

  // Drop any parent link whose target this viewer cannot open.
  for (const [kind, id] of contextByKind) if (!titles.has(id)) contextByKind.delete(kind);

  const asking = { c, rights, me: drawing.who.id, today: drawing.today, lookup };
  const options: Array<KinEngineQuickAddOption> = [];

  for (const outline of outlines) {
    if (company.paused.has(outline.space)) continue;
    for (const kindName of outline.kinds) {
      if (input.kind !== undefined && kindName !== input.kind) continue;
      const kind = c.kinds[kindName];
      if (kind === undefined) continue;
      // Part kinds belong inside their parent record; offer them only when on that parent. A form
      // already open there asks for its own kind.
      if (kind.part !== undefined && input.kind === undefined) {
        if (about?.kind !== kind.part.to || !rights.mayWith(about, "edit")) continue;
      }
      const base = addDoable(asking, kindName, about);
      if (base === undefined) continue;

      const prefilledTitles: Array<string> = [];
      const seenPrefilled = new Set<string>();
      const notePrefilled = (id: string) => {
        const title = titles.get(id);
        if (title !== undefined && title !== "" && !seenPrefilled.has(id)) {
          seenPrefilled.add(id);
          prefilledTitles.push(title);
        }
      };

      const asks: Array<KinEngineFormField> = base.asks.map((field) => {
        if (field.type._tag !== "link" || field.type.many) return field;
        // `addDoable` already filled the link to `about`, and what a field suggests from it.
        const start = field.start;
        if (
          start !== null &&
          start !== undefined &&
          typeof start === "object" &&
          start._tag === "links"
        ) {
          const id = start.to[0]?.id;
          if (id !== null && id !== undefined && [...contextByKind.values()].includes(id))
            notePrefilled(id);
          return field;
        }
        // Fill link to an ancestor of `about` or `link: any`.
        const targetId = field.type.kind === "any" ? about?.id : contextByKind.get(field.type.kind);
        if (targetId === undefined) return field;
        const title = titles.get(targetId);
        if (title === undefined) return field;
        notePrefilled(targetId);
        const { more: _more, ...rest } = field;
        return {
          ...rest,
          start: { _tag: "links", to: [{ id: targetId, title }] },
        };
      });

      const doable: KinEngineDoable = { ...base, asks };
      const { one, many } = kindWords(kindName, kind.d as never);
      options.push({
        space: outline.space,
        spaceName: outline.name,
        kind: kindName,
        one,
        many,
        doable,
        prefilled: prefilledTitles,
        sameSpace: outline.space === input.space,
      });
    }
  }

  // Same Space first, then kinds that picked up context from the open record, preserving author order.
  options.sort((a, b) => {
    const spaceDiff = Number(b.sameSpace) - Number(a.sameSpace);
    if (spaceDiff !== 0) return spaceDiff;
    const prefillDiff = Number(b.prefilled.length > 0) - Number(a.prefilled.length > 0);
    if (prefillDiff !== 0) return prefillDiff;
    return 0;
  });

  const aboutRow: KinEngineRow | undefined =
    about === undefined
      ? undefined
      : {
          id: about.id,
          kind: about.kind,
          rev: about.rev,
          title: aboutTitle ?? "",
          cells: Object.fromEntries(
            Object.entries(about.cells).flatMap(([name, value]) => {
              const ty = typeIn(c.kinds[about.kind]!, name);
              return ty === undefined
                ? []
                : [[name, cellOf(ty, value, about.currency, lookup)] as const];
            }),
          ),
          can: [],
          ...(about.stage === null ? {} : { stage: about.stage }),
          ...standing(c, about, drawing.who.id, drawing.now ?? `${drawing.today}T00:00`),
        };

  return {
    options,
    ...(aboutRow === undefined ? {} : { about: aboutRow }),
  } satisfies KinEngineQuickAddResult;
});
