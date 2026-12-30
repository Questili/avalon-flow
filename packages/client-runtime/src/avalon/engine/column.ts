import type {
  AvalonEngineColumn,
  AvalonEngineListBlock,
  AvalonEngineRow,
  AvalonEngineSentField,
} from "@t3tools/contracts/avalonEngine";
import { AVALON_ENGINE_MANY_MAX } from "@t3tools/contracts/avalonEngineMany";
import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import { msg, part, plural, type M } from "gt-i18n";
import { useEffect, useRef, useState } from "react";

import { avalonSessionEnds } from "../avalonSessionEnd.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonCellText } from "./cells.ts";
import { AVALON_ENGINE_COPY } from "./copy.ts";
import {
  avalonCellCommand,
  avalonDraftValue,
  avalonRowCurrency,
  currencyOf,
  type AvalonDraftValue,
  type AvalonFormContext,
} from "./forms.ts";
import type { AvalonEngineListPlace } from "./hooks.ts";
import { avalonViewQuery, type AvalonViewQuery } from "./lists.ts";
import type { AvalonLookContext } from "./lookTypes.ts";
import { makeAvalonEngineMany, makeAvalonManySend, type AvalonManySaved } from "./many.ts";
import { makeAvalonEngineViewsClient } from "./views.ts";

/** One field typed down a list, each record with its own, saved together. */
export const AVALON_COLUMN_COPY = {
  fillIn: msg("Fill in"),
  fillInOne: (field: string) => msg`Fill in ${{ field }}`,
  save: (count: number) => (count === 0 ? AVALON_ENGINE_COPY.save : msg`Save ${{ count }}`),
  next: msg("Next"),
  previous: msg("Previous"),
  notSaved: (count: number) => msg`${{ count }} not saved`,
  noBox: (count: number) =>
    msg`${plural(
      { count },
      {
        one: part`${{ count }} pasted line had no row to go in.`,
        other: part`${{ count }} pasted lines had no row to go in.`,
      },
    )}`,
  unread: (text: string) => msg`“${{ text }}” isn't one of the choices.`,
  notDay: (text: string) => msg`Write “${{ text }}” as a day, such as 2026-12-24.`,
  removedFromList: (count: number) =>
    msg`${plural(
      { count },
      {
        one: part`${{ count }} edited row is no longer in this list and won't be saved.`,
        other: part`${{ count }} edited rows are no longer in this list and won't be saved.`,
      },
    )}`,
  removedRowDetail: msg("No longer in this list"),
  discardRemoved: msg("Discard"),
  cantEdit: msg("You can't edit this row any more."),
  changedSaveAgain: msg("Changed since you started. Save again to keep yours."),
};

/** What of a list can be typed down it by this reader: one plain value on each record. */
export const avalonColumnFields = (
  block: Pick<AvalonEngineListBlock, "columns" | "can">,
  /** What each row is called by already. */
  title: AvalonEngineColumn | null,
): ReadonlyArray<AvalonEngineColumn> =>
  !block.can.some((one) => one.id === "edit")
    ? []
    : block.columns.filter((column) => {
        const { type } = column;
        if (!column.editable || column.worked || column.name === "stage") return false;
        if (column.name === title?.name) return false;
        return (
          type._tag === "number" ||
          type._tag === "money" ||
          type._tag === "choice" ||
          (type._tag === "text" && type.long !== true) ||
          (type._tag === "date" && !type.time)
        );
      });

/** The cells of one copied column. A blank one leaves its record as it is. */
export const avalonPastedLines = (text: string): ReadonlyArray<string> =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => (line.split("\t")[0] ?? "").trim());

/** A copied cell as this field holds it, or why it can't be. */
function avalonPastedValue(
  { type }: Pick<AvalonEngineColumn, "type">,
  text: string,
  m: M,
): { readonly value: string } | { readonly problem: string } {
  if (type._tag === "choice") {
    const said = text.toLocaleLowerCase();
    const found = type.of.find(
      (one) => one.label.toLocaleLowerCase() === said || one.id.toLocaleLowerCase() === said,
    );
    return found === undefined
      ? { problem: m(AVALON_COLUMN_COPY.unread(text)) }
      : { value: found.id };
  }
  if (type._tag === "date" && !isCalendarDay(text))
    return { problem: m(AVALON_COLUMN_COPY.notDay(text)) };
  return { value: text };
}

interface Typed {
  readonly value: AvalonDraftValue;
  /** What the record held when typing began, to tell when somebody changed it meanwhile. */
  readonly over: AvalonDraftValue;
  /** Concurrent host value already surfaced to the reader; a second Save confirms keeping theirs. */
  readonly seen?: AvalonDraftValue | undefined;
  /** Remembered row title so a vanished dirty row can still be named for discard. */
  readonly title?: string | undefined;
}
type Cells = ReadonlyMap<string, Typed>;

export interface AvalonColumnMissing {
  readonly id: string;
  readonly title: string;
  readonly value: AvalonDraftValue;
}

/** A list may be reopened on another field without losing the first field's unsaved cells. */
const kept = new Map<string, Map<string, Cells>>();
const columnHost = (environmentId: string) => `${encodeURIComponent(environmentId)}/`;
export const avalonColumnKey = (
  { environmentId, orgId }: AvalonScreenTarget,
  { space, screen, record }: AvalonEngineListPlace,
  block: string,
  viewer: string | null,
  query: AvalonViewQuery,
) =>
  viewer
    ? columnHost(environmentId) +
      JSON.stringify([orgId, viewer, space, screen, record, block, avalonViewQuery(query)])
    : null;

avalonSessionEnds.onEnd(({ orgId: environmentId }) => {
  const prefix = columnHost(environmentId);
  for (const key of kept.keys()) if (key.startsWith(prefix)) kept.delete(key);
});

export const avalonColumnLeft = (key: string | null) =>
  key === null ? undefined : kept.get(key)?.keys().next().value;

export function avalonColumnForget(key: string, field: string) {
  const fields = kept.get(key);
  fields?.delete(field);
  if (fields?.size === 0) kept.delete(key);
}

export function avalonColumnKeep(key: string, field: string, cells: Cells) {
  if (cells.size === 0) return avalonColumnForget(key, field);
  const fields = kept.get(key) ?? new Map<string, Cells>();
  fields.set(field, cells);
  kept.set(key, fields);
}

/** The edit ask matching this column, carrying fixed currency and sign rules when present. */
const avalonColumnEditAsk = (
  block: { readonly can?: AvalonEngineListBlock["can"] | undefined },
  column: Pick<AvalonEngineColumn, "name">,
) => block.can?.find((one) => one.id === "edit")?.asks.find((ask) => ask.name === column.name);

/**
 * The currency one Fill-in money cell shows and parses in: the column's fixed currency from the
 * edit ask first, then what this cell already holds, then the record's own currency, then home.
 */
export const avalonColumnRowCurrency = (
  block: { readonly can?: AvalonEngineListBlock["can"] | undefined },
  column: Pick<AvalonEngineColumn, "name" | "type">,
  row: AvalonEngineRow,
  home: string | undefined,
): string | undefined => {
  if (column.type._tag !== "money") return undefined;
  return (
    avalonColumnEditAsk(block, column)?.currency ??
    currencyOf(row.cells[column.name]) ??
    avalonRowCurrency(row) ??
    home
  );
};

/** The newest rows in the order already on screen, dropping IDs absent from the latest response. */
export function avalonColumnRows(
  shown: ReadonlyArray<AvalonEngineRow>,
  newest: ReadonlyArray<AvalonEngineRow>,
): ReadonlyArray<AvalonEngineRow> {
  const fresh = new Map(newest.map((row) => [row.id, row]));
  const kept = shown.flatMap((row) => {
    const live = fresh.get(row.id);
    return live === undefined ? [] : [live];
  });
  const known = new Set(kept.map((row) => row.id));
  return [...kept, ...newest.filter((row) => !known.has(row.id))];
}

const sentAsDraft = (
  value: typeof AvalonEngineSentField.Type,
  fallback: AvalonDraftValue,
  locale?: string,
): AvalonDraftValue => {
  if (value === null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return avalonDraftValue(value, locale);
  if ("minor" in value && "currency" in value)
    return avalonDraftValue({ _tag: "money", amounts: [value] }, locale);
  return fallback;
};

const without = <V>(held: ReadonlyMap<string, V>, ids: Iterable<string>) => {
  const next = new Map(held);
  for (const id of ids) next.delete(id);
  return next;
};
const NOTHING: ReadonlyMap<string, never> = new Map<string, never>();
const PAGE = 200;

export function makeAvalonEngineColumnHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { query: readPage } = makeAvalonEngineViewsClient(app.runtime);
  const { manyCalls } = makeAvalonEngineMany(app);

  /** Every row of a list as its reader has it narrowed and sorted; null until all are here. */
  function useColumnRows(
    target: AvalonScreenTarget,
    place: AvalonEngineListPlace,
    block: string,
    query: AvalonViewQuery,
    /** Moves with every change on the page, which reads them again. */
    seq: number,
  ) {
    const { environmentId, orgId } = target;
    const { space, screen, record } = place;
    const asked = JSON.stringify(avalonViewQuery(query));
    const [rows, setRows] = useState<ReadonlyArray<AvalonEngineRow> | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const fetchAll = async (): Promise<
      | { readonly ok: true; readonly rows: ReadonlyArray<AvalonEngineRow> }
      | { readonly ok: false; readonly problem: string }
    > => {
      const found: Array<AvalonEngineRow> = [];
      let cursor: string | undefined;
      do {
        const page = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, readPage, {
              environmentId,
              input: {
                orgId,
                space,
                screen,
                ...(record === undefined ? {} : { record }),
                block,
                ...(JSON.parse(asked) as ReturnType<typeof avalonViewQuery>),
                size: PAGE,
                ...(cursor === undefined ? {} : { cursor }),
              },
            }),
        });
        if (!page.ok) return { ok: false, problem: page.problem };
        found.push(...page.value.block.rows);
        cursor = page.value.block.next;
      } while (cursor !== undefined && found.length < AVALON_ENGINE_MANY_MAX);
      return { ok: true, rows: found };
    };
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the whole list from the host, and again when a record in it changes
    useEffect(() => {
      let current = true;
      const read = async () => {
        const result = await fetchAll();
        if (!current) return;
        if (!result.ok) return setProblem(result.problem);
        setProblem(null);
        setRows((held) => avalonColumnRows(held ?? [], result.rows));
      };
      void read();
      return () => {
        current = false;
      };
    }, [environmentId, orgId, space, screen, record, block, asked, seq, attempt]);
    const revalidate = async () => {
      const result = await fetchAll();
      if (!result.ok) {
        setProblem(result.problem);
        return result;
      }
      setProblem(null);
      setRows((held) => avalonColumnRows(held ?? [], result.rows));
      return result;
    };
    return { rows, problem, retry: () => setAttempt((count) => count + 1), revalidate };
  }

  function useAvalonColumn(input: {
    readonly target: AvalonScreenTarget;
    readonly draftKey: string;
    readonly place: AvalonEngineListPlace;
    readonly block: Pick<AvalonEngineListBlock, "id"> & {
      readonly can?: AvalonEngineListBlock["can"] | undefined;
    };
    readonly column: AvalonEngineColumn;
    readonly query: AvalonViewQuery;
    readonly seq: number;
    readonly online: boolean;
    readonly context: AvalonFormContext & { readonly m: M };
    readonly look: AvalonLookContext;
    readonly onSaved: (saved: AvalonManySaved) => void;
    /** Everything typed is saved. */
    readonly onDone: () => void;
  }) {
    const { block, column, context, place, target } = input;
    const { m } = context;
    const key = input.draftKey;
    const session = () => avalonSessionEnds.namespaceOf(target.environmentId).sessionId;
    const [opened] = useState(session);
    const read = useColumnRows(target, place, block.id, input.query, input.seq);
    const [typed, setTyped] = useState<Cells>(() => kept.get(key)?.get(column.name) ?? NOTHING);
    const latest = useRef(typed);
    const [refused, setRefused] = useState<ReadonlyMap<string, string>>(NOTHING);
    /** Saved a moment ago, until the list is read again: the box never falls back meanwhile. */
    const [settled, setSettled] =
      useState<ReadonlyMap<string, { readonly value: AvalonDraftValue; readonly rev: number }>>(
        NOTHING,
      );
    const [problem, setProblem] = useState<string | null>(null);
    const [spilled, setSpilled] = useState(0);
    const [saving, setSaving] = useState(false);
    const sending = useRef(false);
    const [send] = useState(() =>
      makeAvalonManySend({
        calls: manyCalls(target.environmentId),
        orgId: target.orgId,
        newId: app.newId,
      }),
    );
    const rows = read.rows ?? [];
    const liveIds = new Set(rows.map((row) => row.id));
    const missing: ReadonlyArray<AvalonColumnMissing> =
      read.rows === null
        ? []
        : [...typed.entries()].flatMap(([id, entry]) =>
            liveIds.has(id)
              ? []
              : [
                  {
                    id,
                    title: entry.title?.trim() || m(AVALON_ENGINE_COPY.untitled),
                    value: entry.value,
                  },
                ],
          );
    const activeCount = rows.reduce((n, row) => n + (typed.has(row.id) ? 1 : 0), 0);
    const type = (next: ReadonlyMap<string, Typed>) => {
      if (session() !== opened) return;
      latest.current = next;
      setTyped(next);
      avalonColumnKeep(key, column.name, next);
    };
    const dropMissing = (id?: string) => {
      const ids = id === undefined ? missing.map((one) => one.id) : [id];
      if (ids.length === 0) return;
      type(without(latest.current, ids));
      setRefused((prev) => without(prev, ids));
    };
    const heldBy = (row: AvalonEngineRow) =>
      avalonDraftValue(row.cells[column.name], context.locale);
    const may = (row: AvalonEngineRow) => row.can.includes("edit");
    const editAsk = avalonColumnEditAsk(block, column);
    const cellColumn = { ...column, currency: editAsk?.currency, signed: editAsk?.signed };
    const rowCurrency = (row: AvalonEngineRow) =>
      avalonColumnRowCurrency(block, column, row, context.currency);
    const boxOf = (row: AvalonEngineRow) => {
      const mine = typed.get(row.id);
      const done = settled.get(row.id);
      const now = heldBy(row);
      return {
        value: mine?.value ?? (done?.rev === row.rev ? done.value : now),
        may: may(row),
        problem: refused.get(row.id) ?? null,
        currency: rowCurrency(row),
        /** What somebody else made of it while something is typed here. */
        moved:
          mine !== undefined && mine.over !== now
            ? (avalonCellText(column.type, row.cells[column.name], input.look) ?? "")
            : null,
      };
    };
    const put = (row: AvalonEngineRow, value: AvalonDraftValue) => {
      const prev = latest.current.get(row.id);
      const now = heldBy(row);
      const before = prev?.over ?? now;
      const seen = before !== now ? now : prev?.seen;
      const title = row.title.trim() || prev?.title;
      type(
        value === before && value === now
          ? without(latest.current, [row.id])
          : new Map(latest.current).set(row.id, {
              value,
              over: before,
              ...(seen === undefined ? {} : { seen }),
              title,
            }),
      );
      setSpilled(0);
      if (refused.has(row.id)) setRefused(without(refused, [row.id]));
    };
    /** Copied cells go in this row and down from it. */
    const fill = (from: AvalonEngineRow, text: string) => {
      const lines = avalonPastedLines(text);
      const start = rows.findIndex((row) => row.id === from.id);
      const next = new Map(latest.current);
      const wrong = new Map(refused);
      let lost = 0;
      for (const [at, line] of lines.entries()) {
        const row = rows[start + at];
        if (line === "") continue;
        if (row === undefined || !may(row)) {
          lost += 1;
          continue;
        }
        const said = avalonPastedValue(column, line, m);
        wrong.delete(row.id);
        if ("problem" in said) wrong.set(row.id, said.problem);
        else
          next.set(row.id, {
            value: said.value,
            over: next.get(row.id)?.over ?? heldBy(row),
            title: row.title.trim() || next.get(row.id)?.title,
          });
      }
      type(next);
      setRefused(wrong);
      setSpilled(lost);
      return rows[Math.min(start + lines.length, rows.length) - 1] ?? from;
    };
    /** Answers the records whose value stays in its box, with why. */
    const save = async (): Promise<ReadonlyMap<string, string>> => {
      if (session() !== opened || sending.current || !input.online || activeCount === 0)
        return NOTHING;
      // Snapshot before awaiting revalidation so edits typed after pressing Save stay local.
      const snapshot = latest.current;
      setProblem(null);
      setSpilled(0);
      sending.current = true;
      setSaving(true);
      try {
        const fresh = await read.revalidate();
        if (session() !== opened || kept.get(key)?.get(column.name) !== latest.current)
          return NOTHING;
        if (!fresh.ok) {
          setProblem(fresh.problem);
          return NOTHING;
        }
        const liveRows = avalonColumnRows(rows, fresh.rows);
        const wrong = new Map<string, string>();
        const same: Array<string> = [];
        const seenConflicts = new Map<string, AvalonDraftValue>();
        const values: Array<{
          readonly id: string;
          readonly value: typeof AvalonEngineSentField.Type;
        }> = [];
        for (const row of liveRows) {
          const mine = snapshot.get(row.id);
          if (mine === undefined) continue;
          // If the user edited this row again while revalidating, keep the newer edit for next Save.
          if (latest.current.get(row.id) !== mine) continue;
          if (!may(row)) {
            wrong.set(row.id, m(AVALON_COLUMN_COPY.cantEdit));
            continue;
          }
          const made = avalonCellCommand(row, cellColumn, mine.value, {
            ...context,
            currency: rowCurrency(row),
          });
          if (!made.ok) {
            wrong.set(row.id, made.problems[column.name] ?? "");
            continue;
          }
          if (made.command?.do !== "edit") {
            same.push(row.id);
            continue;
          }
          const freshNow = heldBy(row);
          if (mine.over !== freshNow && mine.seen !== freshNow) {
            wrong.set(row.id, m(AVALON_COLUMN_COPY.changedSaveAgain));
            seenConflicts.set(row.id, freshNow);
            continue;
          }
          values.push({ id: row.id, value: made.command.with[column.name] ?? null });
        }
        setRefused(wrong);
        if (same.length > 0 || seenConflicts.size > 0) {
          const next = new Map(latest.current);
          for (const id of same) {
            if (next.get(id) === snapshot.get(id)) next.delete(id);
          }
          for (const [id, freshNow] of seenConflicts) {
            const existing = snapshot.get(id);
            if (existing !== undefined && next.get(id) === existing) {
              next.set(id, { ...existing, seen: freshNow });
            }
          }
          type(next);
        }
        if (values.length === 0) {
          if (latest.current.size === 0) input.onDone();
          return wrong;
        }
        const answer = await send(
          { _tag: "some", ids: values.map((one) => one.id) },
          { _tag: "column", field: column.name, values },
        );
        // A late reply cannot resurrect a discarded draft or overwrite a reopened editor.
        if (session() !== opened || kept.get(key)?.get(column.name) !== latest.current)
          return wrong;
        if (!answer.ok) {
          setProblem(answer.problem);
          return wrong;
        }
        const stays = new Map(
          answer.check.stays.flatMap((stay) => stay.records.map((one) => [one.id, stay.say])),
        );
        const left = new Map([...wrong, ...stays]);
        setRefused(left);
        // What was typed again while it was being saved stays dirty, with `over` advanced to our own save.
        const nextDraft = new Map(latest.current);
        const done: Array<(typeof values)[number]> = [];
        for (const one of values) {
          if (stays.has(one.id)) continue;
          const sent = snapshot.get(one.id);
          if (sent === undefined) continue;
          const current = nextDraft.get(one.id);
          const savedDraft = sentAsDraft(one.value, sent.value, context.locale);
          if (current === sent || current?.value === savedDraft) {
            done.push(one);
            nextDraft.delete(one.id);
          } else if (current !== undefined) {
            nextDraft.set(one.id, { ...current, over: savedDraft, seen: undefined });
          }
        }
        const revs = new Map(liveRows.map((row) => [row.id, row.rev]));
        setSettled(
          new Map(
            done.map((one) => [
              one.id,
              { value: snapshot.get(one.id)!.value, rev: revs.get(one.id) ?? 0 },
            ]),
          ),
        );
        type(nextDraft);
        if (answer.saved !== null) input.onSaved(answer.saved);
        if (latest.current.size === 0) input.onDone();
        return left;
      } finally {
        sending.current = false;
        setSaving(false);
      }
    };
    return {
      rows: read.rows,
      failed: read.rows === null ? read.problem : null,
      /** A later refresh failed while prior rows are still on screen. */
      stale: read.rows !== null ? read.problem : null,
      retry: read.retry,
      boxOf,
      put,
      fill,
      count: activeCount,
      missing,
      dropMissing,
      refused,
      saving,
      /** What to say over the list: a save that didn't go through, or lines with nowhere to go. */
      says:
        problem ??
        (refused.size > 0
          ? m(AVALON_COLUMN_COPY.notSaved(refused.size))
          : spilled > 0
            ? m(AVALON_COLUMN_COPY.noBox(spilled))
            : null),
      save,
      /** Lets go of everything typed. */
      drop: () => type(NOTHING),
    };
  }

  return { useAvalonColumn };
}
export type AvalonColumn = ReturnType<
  ReturnType<typeof makeAvalonEngineColumnHooks>["useAvalonColumn"]
>;
