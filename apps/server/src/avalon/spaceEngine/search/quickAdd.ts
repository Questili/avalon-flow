import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineQuickAddInput,
  AvalonEngineQuickAddOption,
  AvalonEngineQuickAddResult,
} from "@t3tools/contracts/avalonEngineSearch";
import * as Effect from "effect/Effect";

import { type CompanyDetailName, companyDetailValue } from "../companyDetails.ts";
import { kindOfId } from "../engine.ts";
import { outlinesFor } from "../service/compose.ts";
import { formStarts } from "../service/formStarts.ts";
import type { Drawing } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import {
  addDoable,
  cellOf,
  mentioned,
  recordDoables,
  standing,
  titleOf,
  toldBy,
  typeIn,
  type Lookup,
} from "../service/shapes.ts";
import { kindWords } from "../service/words.ts";
import { openViewer } from "../store/viewer.ts";
import type { RawRow } from "../types.ts";

/**
 * A step's form as one record begins it: with what the record already says, else what a record it
 * points at says. Only what this person may read is filled in.
 */
const drawStep = Effect.fn("SpaceSearch.drawStep")(function* (
  drawing: Drawing,
  about: RawRow,
  step: string,
) {
  const company = yield* drawing.store.company(drawing.org);
  const { c } = company;
  const kind = c.kinds[about.kind]!;
  const outline = outlinesFor(company).find((one) => one.kinds.includes(about.kind));
  const { records, people: named } = mentioned(c, [about]);
  const viewer = yield* openViewer(drawing, company);
  const [titles, people] = yield* Effect.all([
    viewer.titles(records),
    drawing.people([...named, drawing.who.id]),
  ]);
  const home = drawing.home ?? AVALON_NO_CURRENCY;
  const lookup: Lookup = { titles, people, files: new Map(), home, locale: viewer.locale };
  const { who, today, now } = drawing;
  const details = drawing.store.details && (yield* drawing.store.details(drawing.org));
  const asking = { c, rights: rightsOf(c, who), me: who.id, today, now, details, lookup };
  const doable = recordDoables(asking, about.kind, { edits: [], row: about }).find(
    (one) => one.id === step,
  );
  if (outline === undefined || doable === undefined) return { options: [] };
  const asks = yield* Effect.forEach(doable.asks, (asked) =>
    Effect.gen(function* () {
      const field = kind.fields[asked.name]!;
      if (field.ty.t === "file" || field.ty.t === "files") return asked;
      const told = toldBy(field);
      const link = told === undefined ? undefined : about.cells[told.link];
      const says =
        about.cells[asked.name] ??
        (asked.start === undefined && told !== undefined && typeof link === "string"
          ? (yield* drawing.store.record(drawing.org, who, link))?.cells[told.name]
          : undefined);
      const start = cellOf(field.ty, says ?? undefined, about.currency, lookup);
      return start === null ? asked : { ...asked, start };
    }),
  );
  const { one, many } = kindWords(about.kind, kind.d as never);
  return {
    options: [
      {
        space: outline.space,
        spaceName: outline.name,
        kind: about.kind,
        one,
        many,
        doable: { ...doable, asks },
        prefilled: [],
        sameSpace: true,
      },
    ],
  } satisfies AvalonEngineQuickAddResult;
});

/**
 * Every kind this person may add across live, unpaused Spaces, with links pre-filled from the
 * page and record they are on (E15). Nothing hidden is ever filled in or named.
 */
export const drawQuickAdd = Effect.fn("SpaceSearch.drawQuickAdd")(function* (
  drawing: Drawing,
  input: Omit<AvalonEngineQuickAddInput, "orgId">,
) {
  const company = yield* drawing.store.company(drawing.org);
  const { c } = company;
  const outlines = outlinesFor(company);
  const rights = rightsOf(c, drawing.who);

  const about: RawRow | undefined =
    input.record === undefined
      ? undefined
      : yield* drawing.store.record(drawing.org, drawing.who, input.record);

  if (input.step !== undefined)
    return about === undefined ? { options: [] } : yield* drawStep(drawing, about, input.step);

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

  const home = drawing.home ?? AVALON_NO_CURRENCY;
  const baseLookup: Lookup = { titles: openTitles, people, files, home, locale: viewer.locale };
  const aboutTitle = about === undefined ? undefined : titleOf(c, about, baseLookup);
  const titles = new Map<string, string>(openTitles);
  if (about !== undefined && aboutTitle !== undefined) titles.set(about.id, aboutTitle);
  const { who, today, now } = drawing;
  const details = drawing.store.details && (yield* drawing.store.details(drawing.org));
  const known = yield* formStarts(
    { ...drawing, now, c, rights, details, home },
    (input.kind === undefined ? outlines.flatMap((outline) => outline.kinds) : [input.kind]).filter(
      (name) => {
        const kind = Object.hasOwn(c.kinds, name) ? c.kinds[name] : undefined;
        return kind && (!kind.part || input.kind === name || kind.part.to === about?.kind);
      },
    ),
    about,
  );
  const said = mentioned(c, known.rows);
  for (const [id, title] of yield* viewer.titles([...said.records])) titles.set(id, title);
  for (const [id, title] of known.titles) titles.set(id, title);
  const lookup: Lookup = {
    titles,
    people: new Map([...people, ...(yield* drawing.people([...said.people]))]),
    files,
    home,
    locale: viewer.locale,
    starts: known.starts,
  };

  // Drop any parent link whose target this viewer cannot open.
  for (const [kind, id] of contextByKind) if (!titles.has(id)) contextByKind.delete(kind);

  const asking = {
    c,
    rights,
    me: who.id,
    today,
    now,
    details,
    lookup,
    company: (name: CompanyDetailName) => companyDetailValue(details, today, home, name),
  };
  const parents = new Map<string, RawRow | undefined>();
  const options: Array<AvalonEngineQuickAddOption> = [];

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

      const asks: Array<AvalonEngineFormField> = base.asks.map((field) => {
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
        // A project's client isn't the supplier on an expense for that project.
        if (kind.d.takes?.bills?.from_link === field.name && targetId !== about?.id) return field;
        const title = titles.get(targetId);
        if (title === undefined) return field;
        notePrefilled(targetId);
        const { more: _more, ...rest } = field;
        return {
          ...rest,
          start: { _tag: "links", to: [{ id: targetId, title }] },
        };
      });

      // A preselected parent won't fire a picker change. Start its dependent fields
      // just as if the person picked it, reading each visible parent only once.
      const starts = new Map<string, ReadonlyArray<AvalonEngineFormField>>();
      for (const { from } of asks) {
        if (!from || starts.has(from)) continue;
        const link = asks.find((field) => field.name === from)?.start;
        if (!link || typeof link !== "object" || link._tag !== "links") continue;
        const id = link.to[0]?.id;
        if (!id || id === about?.id) continue;
        if (!parents.has(id)) parents.set(id, yield* drawing.store.record(drawing.org, who, id));
        const parent = parents.get(id);
        if (parent) starts.set(from, addDoable(asking, kindName, parent)?.asks ?? []);
      }
      const doable: AvalonEngineDoable = {
        ...base,
        asks:
          starts.size === 0
            ? asks
            : asks.map((field) =>
                field.from === undefined
                  ? field
                  : (starts
                      .get(field.from)
                      ?.find((one) => one.name === field.name && one.from === field.from) ?? field),
              ),
      };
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

  const aboutRow: AvalonEngineRow | undefined =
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
  } satisfies AvalonEngineQuickAddResult;
});
