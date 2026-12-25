import {
  isCalendarDay,
  AVALON_ENGINE_MANY_MAX,
  type AvalonEngineColumn,
  type AvalonEngineListBlock,
  type AvalonEngineRow,
  type AvalonEngineSentField,
} from "@t3tools/contracts";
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
}
type Cells = ReadonlyMap<string, Typed>;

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

/** The newest rows in the order already on screen, so nothing moves under who types. */
function avalonColumnRows(
  shown: ReadonlyArray<AvalonEngineRow>,
  newest: ReadonlyArray<AvalonEngineRow>,
): ReadonlyArray<AvalonEngineRow> {
  const fresh = new Map(newest.map((row) => [row.id, row]));
  const known = new Set(shown.map((row) => row.id));
  return [
    ...shown.map((row) => fresh.get(row.id) ?? row),
    ...newest.filter((row) => !known.has(row.id)),
  ];
}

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
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the whole list from the host, and again when a record in it changes
    useEffect(() => {
      let current = true;
      const read = async () => {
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
          if (!current) return;
          if (!page.ok) return setProblem(page.problem);
          found.push(...page.value.block.rows);
          cursor = page.value.block.next;
        } while (cursor !== undefined && found.length < AVALON_ENGINE_MANY_MAX);
        setProblem(null);
        setRows((held) => avalonColumnRows(held ?? [], found));
      };
      void read();
      return () => {
        current = false;
      };
    }, [environmentId, orgId, space, screen, record, block, asked, seq, attempt]);
    return { rows, problem, retry: () => setAttempt((count) => count + 1) };
  }

  function useAvalonColumn(input: {
    readonly target: AvalonScreenTarget;
    readonly draftKey: string;
    readonly place: AvalonEngineListPlace;
    readonly block: Pick<AvalonEngineListBlock, "id">;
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
    const type = (next: ReadonlyMap<string, Typed>) => {
      if (session() !== opened) return;
      latest.current = next;
      setTyped(next);
      avalonColumnKeep(key, column.name, next);
    };
    const heldBy = (row: AvalonEngineRow) => avalonDraftValue(row.cells[column.name]);
    const may = (row: AvalonEngineRow) => row.can.includes("edit");
    const boxOf = (row: AvalonEngineRow) => {
      const mine = typed.get(row.id);
      const done = settled.get(row.id);
      const now = heldBy(row);
      return {
        value: mine?.value ?? (done?.rev === row.rev ? done.value : now),
        may: may(row),
        problem: refused.get(row.id) ?? null,
        /** What somebody else made of it while something is typed here. */
        moved:
          mine !== undefined && mine.over !== now
            ? (avalonCellText(column.type, row.cells[column.name], input.look) ?? "")
            : null,
      };
    };
    const put = (row: AvalonEngineRow, value: AvalonDraftValue) => {
      const before = latest.current.get(row.id)?.over ?? heldBy(row);
      type(
        value === before && value === heldBy(row)
          ? without(latest.current, [row.id])
          : new Map(latest.current).set(row.id, { value, over: before }),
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
        else next.set(row.id, { value: said.value, over: next.get(row.id)?.over ?? heldBy(row) });
      }
      type(next);
      setRefused(wrong);
      setSpilled(lost);
      return rows[Math.min(start + lines.length, rows.length) - 1] ?? from;
    };
    /** Answers the records whose value stays in its box, with why. */
    const save = async (): Promise<ReadonlyMap<string, string>> => {
      if (session() !== opened || sending.current || !input.online || typed.size === 0)
        return NOTHING;
      const wrong = new Map<string, string>();
      const same: Array<string> = [];
      const values: Array<{
        readonly id: string;
        readonly value: typeof AvalonEngineSentField.Type;
      }> = [];
      for (const row of rows) {
        const mine = typed.get(row.id);
        if (mine === undefined) continue;
        const made = avalonCellCommand(row, column, mine.value, {
          ...context,
          currency: avalonRowCurrency(row) ?? context.currency,
        });
        if (!made.ok) wrong.set(row.id, made.problems[column.name] ?? "");
        else if (made.command?.do !== "edit") same.push(row.id);
        else values.push({ id: row.id, value: made.command.with[column.name] ?? null });
      }
      setProblem(null);
      setSpilled(0);
      setRefused(wrong);
      if (same.length > 0) type(without(latest.current, same));
      if (values.length === 0) {
        if (latest.current.size === 0) input.onDone();
        return wrong;
      }
      sending.current = true;
      setSaving(true);
      const answer = await send(
        { _tag: "some", ids: values.map((one) => one.id) },
        { _tag: "column", field: column.name, values },
      );
      sending.current = false;
      setSaving(false);
      // A late reply cannot resurrect a discarded draft or overwrite a reopened editor.
      if (kept.get(key)?.get(column.name) !== latest.current) return wrong;
      if (!answer.ok) {
        setProblem(answer.problem);
        return wrong;
      }
      const stays = new Map(
        answer.check.stays.flatMap((stay) => stay.records.map((one) => [one.id, stay.say])),
      );
      const left = new Map([...wrong, ...stays]);
      setRefused(left);
      // What was typed again while it was being saved is still to save.
      const done = values.filter(
        (one) => !stays.has(one.id) && latest.current.get(one.id) === typed.get(one.id),
      );
      const revs = new Map(rows.map((row) => [row.id, row.rev]));
      setSettled(
        new Map(
          done.map((one) => [
            one.id,
            { value: typed.get(one.id)!.value, rev: revs.get(one.id) ?? 0 },
          ]),
        ),
      );
      type(
        without(
          latest.current,
          done.map((one) => one.id),
        ),
      );
      if (answer.saved !== null) input.onSaved(answer.saved);
      if (latest.current.size === 0) input.onDone();
      return left;
    };
    return {
      rows: read.rows,
      failed: read.rows === null ? read.problem : null,
      retry: read.retry,
      boxOf,
      put,
      fill,
      count: typed.size,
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
