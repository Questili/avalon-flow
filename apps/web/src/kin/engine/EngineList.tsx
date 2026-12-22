import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinListLook,
  type KinListView,
  type KinLookContext,
  type KinRowLook,
} from "@t3tools/client-runtime/kin/engine/spaceLook";
import { kinLaneDrop } from "@t3tools/client-runtime/kin/engine/forms";
import {
  KIN_LIST_QUERY,
  kinListControls,
  type KinListQuery,
} from "@t3tools/client-runtime/kin/engine/lists";
import { kinSpaceDayIn, type KinEngineColumn, type KinEngineRow } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { KinTaskTick } from "../KinTaskRowParts";
import { KinFilter, type KinFilterGroup } from "../KinWorkParts";
import { BlockHeader } from "../space/BlockHeader";
import { ListBoard } from "../space/ListBoard";
import { ListCalendar } from "../space/ListCalendar";
import { ListRows } from "../space/ListRows";
import { ListTable } from "../space/ListTable";
import { ViewSwitch } from "../space/ListTools";
import { SpaceNote } from "../space/surfaces";
import { Amount } from "../space/values";
import { EngineMore } from "./EngineBlocks";
import { engineDrawn, type EngineShape, type useEngineKit } from "./engineDrawn";
import type { EngineHost, EngineListRead } from "./engineHost";
import type { EngineActs } from "./useEngineActs";

const GLANCE = 8;
const ANY = "\u0000any";

/** The lists this one shares its place with. */
export interface EngineTabs {
  readonly lists: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly count: number;
  }>;
  readonly current: string;
  readonly pick: (id: string, ask: KinListQuery) => void;
}

/** Records of one kind, as rows, a table, a board or a calendar, under the app's own list header. */
export function EngineList(props: {
  readonly state: EngineListRead;
  readonly host: EngineHost;
  readonly context: KinLookContext;
  readonly kit: ReturnType<typeof useEngineKit>;
  readonly acts: EngineActs;
  readonly about: KinEngineRow | undefined;
  /** A pane or a record: a list with many columns keeps to rows there. */
  readonly narrow: boolean;
  /** The page's own button already adds one of these. */
  readonly addShown: boolean;
  readonly tabs?: EngineTabs | undefined;
}) {
  const { state, host, acts, tabs } = props;
  const gt = useGT();
  const m = useMessages();
  const wide = useMediaQuery("(width >= 56rem)");
  const [picked, setPicked] = useState<KinListView | undefined>();
  const [unfolded, setUnfolded] = useState(false);
  const [searching, setSearching] = useState(false);
  const { query: ask } = state;
  const group = ask.group ?? state.block.by;
  const look = kinListLook(state.block, props.context, {
    about: props.about,
    group,
    view: picked,
  });
  const shape: EngineShape =
    // A list whose records are ticked off keeps its ticks, which a table has no place for.
    look.view === "rows" &&
    look.table &&
    wide &&
    !props.narrow &&
    look.lead !== "entry" &&
    look.lead !== "tick"
      ? "table"
      : look.view;
  const folded = look.lanes.filter((lane) => lane.folded && lane.count > 0);
  const lastOpen = look.lanes.findLast((lane) => !lane.folded);
  const blocked = !host.online || !host.may || acts.busy !== null;
  const tickOf = (row: KinRowLook) => {
    const { lead } = row;
    if (lead._tag !== "tick") return null;
    return (
      <span className="[&>*]:mt-0 [&>*]:pt-0">
        <KinTaskTick
          state={lead.on ? "done" : "open"}
          tick={lead.run === null || !host.online || !host.may ? null : lead.on ? "reopen" : "done"}
          title={row.title}
          saving={acts.busy === row.id}
          onTick={() => lead.run !== null && void acts.run(lead.run, row.row)}
        />
      </span>
    );
  };
  const menuOf = (row: KinRowLook) => {
    const tick = row.lead._tag === "tick" ? row.lead.run : null;
    // A row carries only the fields its list shows, so changing one is done on its own page.
    const can = row.can.filter((one) => one !== tick && one.id !== "edit");
    return can.length === 0 || host.made === true ? null : (
      <EngineMore
        title={row.title}
        can={can}
        row={row.row}
        disabled={blocked}
        onRun={(one) => void acts.run(one, row.row)}
      />
    );
  };
  const foldedAfter = (value: string | null) =>
    value !== lastOpen?.value || folded.length === 0 || unfolded ? null : (
      <Button size="xs" variant="ghost-muted" onClick={() => setUnfolded(true)}>
        {folded.map((lane) => `${lane.count} ${lane.label}`).join(", ")}
      </Button>
    );
  const drawn = engineDrawn({
    look,
    shape,
    kit: props.kit,
    group,
    unfolded,
    late: gt`Late`,
    opener: (row) => () => host.open(row.row),
    move: async (row, to) => {
      const drop = kinLaneDrop(look, row, { value: to });
      if (drop._tag === "ask") return acts.run(drop.doable, row.row);
      return drop._tag === "send" && acts.send([drop.command], row.row);
    },
    slots: {
      control: tickOf,
      end: menuOf,
      lane: foldedAfter,
    },
  });
  const count = look.lanes.length > 0 || state.narrowed ? look.count : state.block.count;
  // A few records on a record's page are read at a glance: narrowing them is only noise.
  const narrows =
    state.still !== true &&
    (searching ||
      state.narrowed ||
      state.block.count > (props.about === undefined ? (tabs === undefined ? 1 : 0) : GLANCE));
  const total = shape === "table" ? null : look.total;
  const empty = look.rows.length === 0 && !state.narrowed && state.failed === null;
  // On a record's page an empty list is one line, so the record's own fields stay in sight.
  const quiet = empty && props.about !== undefined && tabs === undefined;
  const nothing = empty && (tabs?.lists.every((one) => one.count === 0) ?? true);
  const search = (
    <Input
      autoFocus={tabs === undefined}
      type="search"
      {...(tabs === undefined ? { size: "sm" as const } : {})}
      aria-label={gt`Search ${look.label}`}
      placeholder={gt`Search`}
      value={ask.search ?? ""}
      onChange={(event) => state.setQuery({ ...ask, search: event.currentTarget.value })}
    />
  );
  const tools = (
    <>
      {!narrows || tabs !== undefined ? null : (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Search ${look.label}`}
          title={gt`Search`}
          aria-pressed={searching}
          onClick={() => {
            const { search: _search, ...rest } = ask;
            if (searching) state.setQuery(rest);
            setSearching(!searching);
          }}
        >
          <SearchIcon />
        </Button>
      )}
      {narrows ? <EngineFilter state={state} onNarrow={state.setQuery} host={host} /> : null}
      {empty ? null : (
        <ViewSwitch
          block={drawn.block}
          kit={{ m }}
          view={{
            views: look.views,
            shown: look.view,
            pick: (view) => setPicked(view === "table" ? "rows" : view),
          }}
        />
      )}
      {look.add === null || props.addShown || (empty && !quiet) || host.made === true ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={blocked}
          onClick={() => look.add !== null && void acts.run(look.add, undefined)}
        >
          <PlusIcon />
          {look.add.label}
        </Button>
      )}
    </>
  );
  return (
    <section
      className="group/block @container/block flex min-w-0 flex-col gap-3"
      data-kin-block={look.id}
      data-kin-layout={shape}
      aria-busy={state.loading || undefined}
      onPointerDown={state.hold}
    >
      {tabs === undefined ? (
        <>
          <BlockHeader
            block={drawn.block}
            count={count}
            total={total}
            tools={
              <div
                className={cn(
                  "flex min-w-0 flex-wrap items-center gap-2",
                  (narrows || (look.views.length > 1 && !empty)) &&
                    "basis-full @2xl/block:basis-auto",
                )}
              >
                <span className="flex-1" />
                {tools}
              </div>
            }
          />
          {searching ? search : null}
        </>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="max-w-full min-w-0 basis-full overflow-x-auto @2xl/block:basis-auto">
            <ToggleGroup
              aria-label={gt`Lists`}
              value={[tabs.current]}
              onValueChange={(value) => {
                const [next] = value;
                if (next !== undefined) tabs.pick(next, ask);
              }}
            >
              {tabs.lists.map((one) => {
                const held = one.id === tabs.current ? count : one.count;
                return (
                  <Toggle key={one.id} value={one.id} aria-label={`${one.label}, ${held}`}>
                    {one.label}
                    <span className="text-muted-foreground tabular-nums">{held}</span>
                  </Toggle>
                );
              })}
            </ToggleGroup>
          </div>
          <div className="min-w-40 flex-1">
            {state.still === true || (nothing && ask.search === undefined) ? null : search}
          </div>
          {total === null ? null : (
            <Amount text={total} className="text-sm font-semibold text-foreground" />
          )}
          {tools}
        </div>
      )}
      {look.same.length === 0 ? null : (
        <p className="flex min-w-0 flex-wrap gap-x-4 text-xs text-muted-foreground">
          {look.same.map((cell) => (
            <span key={cell.name}>
              {cell.label}: <Amount quiet text={cell.text ?? ""} />
            </span>
          ))}
        </p>
      )}
      {state.fresh === 0 && !state.moved ? null : (
        <div className="flex justify-center">
          <Button size="xs" variant="outline" onClick={state.showNew}>
            {state.fresh === 0 ? gt`Show the latest` : gt`${state.fresh} new`}
          </Button>
        </div>
      )}
      {state.failed !== null ? (
        <div className="flex flex-col items-start gap-3">
          <Alert variant="error">
            <AlertDescription>{state.failed.problem}</AlertDescription>
          </Alert>
          {state.failed.retry ? (
            <Button size="sm" variant="outline" onClick={state.retry}>
              {m(KIN_RETRY)}
            </Button>
          ) : null}
        </div>
      ) : quiet ? null : look.rows.length === 0 ? (
        <SpaceNote className="flex-col gap-3">
          {state.narrowed ? gt`Nothing matches.` : look.empty}
          {state.narrowed ? (
            <Button size="sm" variant="outline" onClick={() => state.setQuery(KIN_LIST_QUERY)}>
              {gt`Clear`}
            </Button>
          ) : look.add !== null && host.made !== true ? (
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => look.add !== null && void acts.run(look.add, undefined)}
            >
              <PlusIcon />
              {look.add.label}
            </Button>
          ) : null}
        </SpaceNote>
      ) : shape === "board" ? (
        <ListBoard {...drawn} />
      ) : shape === "calendar" ? (
        <ListCalendar {...drawn} />
      ) : shape === "table" ? (
        <ListTable
          {...drawn}
          rowEnd={
            look.rows.some((row) => row.can.length > 0)
              ? (row) => drawn.slots?.end?.(row)
              : undefined
          }
        />
      ) : (
        <ListRows {...drawn} />
      )}
      {state.more === null ? null : (
        <div className="flex items-center justify-center pt-1">
          <Button
            size="xs"
            variant="outline"
            disabled={state.loading || !host.online}
            aria-busy={state.loading}
            onClick={state.more}
          >
            {m(KIN_SPACE_COPY.showMore)}
          </Button>
        </div>
      )}
    </section>
  );
}

const DAY_MS = 86_400_000;
/** Days are the company's, not this browser's. */
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Filter, sort and group in the app's one Filter control. */
function EngineFilter(props: {
  readonly state: EngineListRead;
  readonly host: EngineHost;
  readonly onNarrow: (ask: KinListQuery) => void;
}) {
  const gt = useGT();
  const { state, host } = props;
  const { query: ask, block } = state;
  const controls = kinListControls(block);
  const filters = ask.filters ?? [];
  const today = kinSpaceDayIn(host.zone)(host.now) * DAY_MS;
  const optionsOf = (column: KinEngineColumn): ReadonlyArray<{ value: string; label: string }> => {
    const { type } = column;
    if (type._tag === "choice") return type.of.map((one) => ({ value: one.id, label: one.label }));
    if (type._tag === "person") {
      const people = new Map(host.people.map((one) => [one.id, one.name]));
      for (const row of block.rows) {
        const cell = row.cells[column.name];
        if (cell !== null && typeof cell === "object" && cell._tag === "people")
          for (const one of cell.who) people.set(one.id, one.name);
      }
      return [...people].map(([value, label]) => ({ value, label }));
    }
    if (type._tag === "date")
      return [
        { value: "past", label: gt`Before today` },
        { value: "today", label: gt`Today` },
        { value: "week", label: gt`Next 7 days` },
      ];
    return [];
  };
  const dates = (value: string) =>
    value === "past"
      ? { before: iso(today) }
      : value === "today"
        ? { from: iso(today), before: iso(today + DAY_MS) }
        : { from: iso(today), before: iso(today + 7 * DAY_MS) };
  const pickedOf = (column: KinEngineColumn) => {
    const one = filters.find((filter) => filter.name === column.name);
    if (one === undefined) return ANY;
    if (one.is !== undefined) return one.is[0] ?? ANY;
    return one.from === undefined ? "past" : one.before === iso(today + DAY_MS) ? "today" : "week";
  };
  const long = true;
  const narrowable = controls.filter.filter((one) => optionsOf(one).length > 1);
  const groups: KinFilterGroup[] = narrowable.map((column) => ({
    label: column.label,
    long,
    value: pickedOf(column),
    options: [{ value: ANY, label: gt`Any` }, ...optionsOf(column)],
    onChange: (value) => {
      const rest = filters.filter((one) => one.name !== column.name);
      const next =
        value === ANY
          ? rest
          : [
              ...rest,
              column.type._tag === "date"
                ? { name: column.name, ...dates(value) }
                : { name: column.name, is: [value] },
            ];
      const { filters: _filters, ...others } = ask;
      props.onNarrow(next.length === 0 ? others : { ...others, filters: next });
    },
  }));
  if (block.rows.length > 1 || state.narrowed) {
    const { sort: _sort, ...unsorted } = ask;
    const { group: _group, ...ungrouped } = ask;
    groups.push({
      label: gt`Sort by`,
      long,
      value: ask.sort === undefined ? ANY : `${ask.sort.name}:${ask.sort.down ? "down" : "up"}`,
      options: [
        { value: ANY, label: gt`Usual order` },
        ...controls.sort.flatMap((one) =>
          one.type._tag === "date" || one.type._tag === "money" || one.type._tag === "number"
            ? [
                { value: `${one.name}:up`, label: sortWords(one, false) },
                { value: `${one.name}:down`, label: sortWords(one, true) },
              ]
            : [{ value: `${one.name}:up`, label: one.label }],
        ),
      ],
      onChange: (value) => {
        const [name = "", way] = value.split(":");
        props.onNarrow(value === ANY ? unsorted : { ...ask, sort: { name, down: way === "down" } });
      },
    });
    const groupable = controls.group;
    if (groupable.length > 0)
      groups.push({
        label: gt`Group by`,
        long,
        value: ask.group ?? ANY,
        options: [
          { value: ANY, label: gt`Usual groups` },
          ...groupable.map((one) => ({ value: one.name, label: one.label })),
        ],
        onChange: (value) => props.onNarrow(value === ANY ? ungrouped : { ...ask, group: value }),
      });
  }
  function sortWords(column: KinEngineColumn, down: boolean) {
    if (column.type._tag === "date")
      return down ? gt`${column.label}, latest first` : gt`${column.label}, earliest first`;
    return down ? gt`${column.label}, most first` : gt`${column.label}, least first`;
  }
  const named = narrowable.flatMap((column) => {
    const value = pickedOf(column);
    const option = optionsOf(column).find((one) => one.value === value);
    return option === undefined ? [] : [option.label];
  });
  return groups.length === 0 ? null : (
    <KinFilter
      groups={groups}
      chip={named.length === 0 ? null : named.join(", ")}
      onClear={() => {
        const { filters: _filters, ...others } = ask;
        props.onNarrow(others);
      }}
    />
  );
}
