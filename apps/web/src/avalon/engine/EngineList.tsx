import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonWorkDueLabel } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonCellText } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  avalonListLook,
  type AvalonLaneLook,
  type AvalonLookContext,
  type AvalonRowLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { avalonExportList } from "@t3tools/client-runtime/avalon/engine/transfer";
import { avalonBoardDrop, type AvalonListQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import type {
  AvalonEngineCard,
  AvalonEngineListBlock,
  AvalonEngineRow,
  AvalonEngineViewMode,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { AvalonTaskTick } from "../AvalonTaskRowParts";
import { BlockHeader } from "../space/BlockHeader";
import { ListBoard } from "../space/ListBoard";
import { ListCalendar } from "../space/ListCalendar";
import { ListRows } from "../space/ListRows";
import { ListTable } from "../space/ListTable";
import { ViewSwitch } from "../space/ListTools";
import { Amount } from "../space/values";
import { EngineMore } from "./EngineBlocks";
import { EngineFilterChips, EngineListFilter } from "./EngineListFilter";
import { EngineViewsMenu } from "./EngineViewsBar";
import { engineDrawn, type EngineShape, type useEngineKit } from "./engineDrawn";
import type { EngineHost, EngineListRead } from "./engineHost";
import { useAvalonEngineViews } from "./avalonEngineViewsHooks";
import { EngineListMenu } from "./EngineTransferMenu";
import type { EngineActs } from "./useEngineActs";

const GLANCE = 8;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The lists this one shares its place with. */
export interface EngineTabs {
  readonly lists: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly count: number;
  }>;
  readonly current: string;
  readonly pick: (id: string, ask: AvalonListQuery) => void;
}

/** Records of one kind, as rows, a table, a board or a calendar, under the app's own list header. */
export function EngineList(props: {
  readonly state: EngineListRead;
  readonly host: EngineHost;
  readonly space: AvalonEngineCard;
  readonly context: AvalonLookContext;
  readonly kit: ReturnType<typeof useEngineKit>;
  readonly acts: EngineActs;
  readonly about: AvalonEngineRow | undefined;
  /** A pane or a record: a list with many columns keeps to rows there. */
  readonly narrow: boolean;
  /** The page's own button already adds one of these. */
  readonly addShown: boolean;
  /** What the page's own figures already say, so a list's total doesn't say it again. */
  readonly said: ReadonlySet<string>;
  readonly tabs?: EngineTabs | undefined;
}) {
  const { state, host, acts, tabs } = props;
  const gt = useGT();
  const m = useMessages();
  const [unfolded, setUnfolded] = useState(false);
  const [searching, setSearching] = useState(false);
  const [linkLabels, setLinkLabels] = useState<Readonly<Record<string, string>>>({});

  const livePlace = state.still === true ? undefined : state.place;
  const views = useAvalonEngineViews({
    target: host.target,
    viewer: host.me,
    place: livePlace,
    base: state.block,
    seq: state.seq ?? 0,
    start: state.query,
    saves: host.saves,
  });

  const block = views.live ? views.block : state.block;
  const ask = views.query;
  const narrowed = views.live ? views.narrowed : state.narrowed;
  const loading = views.live ? views.loading : state.loading;
  const failed = views.live ? views.failed : state.failed;
  const more = views.live ? views.more : state.more;
  const fresh = views.live ? views.fresh : state.fresh;
  const moved = views.live ? views.moved : state.moved;
  const showNew = views.live ? views.showNew : state.showNew;
  const retry = views.live ? views.retry : state.retry;
  const hold = views.live ? views.hold : state.hold;

  const shape: EngineShape = views.view;
  const boardBy =
    shape === "board"
      ? typeof ask.group === "string" && isSettableLane(block, ask.group)
        ? ask.group
        : views.boardBy
      : block.by;
  const calendarOn = shape === "calendar" ? (views.calendarOn ?? block.on) : block.on;
  const group =
    shape === "board"
      ? boardBy
      : ask.group === null
        ? undefined
        : (ask.group ?? (shape === "calendar" ? undefined : block.by));

  // Supply effective by/on/views so avalonListLook and ListBoard/ListCalendar support all four views.
  const blockViews = views.views.filter(
    (one): one is "rows" | "board" | "calendar" => one !== "table",
  );
  const effectiveBlock: AvalonEngineListBlock = {
    ...block,
    views: blockViews.length === 0 ? ["rows"] : blockViews,
    ...(boardBy === undefined ? {} : { by: boardBy }),
    ...(calendarOn === undefined ? {} : { on: calendarOn }),
  };

  const rawLook = avalonListLook(effectiveBlock, props.context, {
    about: props.about,
    group,
    view: shape === "table" ? "rows" : shape,
  });
  // When grouping by a date column, match rows by their YYYY-MM-DD day and show friendly day labels.
  const groupColumn =
    group === undefined ? undefined : effectiveBlock.columns.find((c) => c.name === group);
  const look =
    group !== undefined && groupColumn?.type._tag === "date"
      ? {
          ...rawLook,
          lanes: dateLanesOf(
            rawLook.rows,
            effectiveBlock,
            group,
            props.context,
            host.now,
            host.zone,
            gt`No date`,
          ),
        }
      : ask.group === null && shape !== "board"
        ? { ...rawLook, lanes: [] }
        : rawLook;

  const folded = look.lanes.filter((lane) => lane.folded && lane.count > 0);
  const lastOpen = look.lanes.findLast((lane) => !lane.folded);
  const blocked = !host.online || !host.may || acts.busy !== null;

  const tickOf = (row: AvalonRowLook) => {
    const { lead } = row;
    if (lead._tag !== "tick") return null;
    return (
      <span className="[&>*]:mt-0 [&>*]:pt-0">
        <AvalonTaskTick
          state={lead.on ? "done" : "open"}
          tick={lead.run === null || !host.online || !host.may ? null : lead.on ? "reopen" : "done"}
          title={row.title || row.row.title}
          label={lead.run?.label}
          saving={acts.busy === row.id}
          onTick={() => lead.run !== null && void acts.run(lead.run, row.row)}
        />
      </span>
    );
  };
  const steps = block.columns.find((one) => one.name === "stage")?.type;
  const lastStage = steps?._tag === "choice" ? steps.of.at(-1)?.id : undefined;
  const menuOf = (row: AvalonRowLook) => {
    const tick = row.lead._tag === "tick" ? row.lead.run : null;
    // A row carries only the fields its list shows, so changing one is done on its own page.
    const can = row.can.filter((one) => one !== tick && one.id !== "edit");
    return can.length === 0 || host.made === true ? null : (
      <EngineMore
        title={row.title || row.row.title}
        can={can}
        row={row.row}
        lastStage={lastStage}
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

  const baseDrawn = engineDrawn({
    look,
    shape,
    kit: props.kit,
    group,
    unfolded,
    late: gt`Late`,
    opener: (row) => () => host.open(row.row),
    move: async (row, to) => {
      const drop = avalonBoardDrop(effectiveBlock, boardBy, row, to === "" ? null : to);
      if (drop._tag === "ask") {
        await acts.run(drop.doable, row.row);
        return true;
      }
      return drop._tag === "send" && acts.send([drop.command], row.row);
    },
    slots: {
      control: tickOf,
      end: menuOf,
      lane: foldedAfter,
    },
  });

  // Refine board lane values (including links) and droppable states via avalonBoardDrop.
  const byId = new Map(look.rows.map((row) => [row.id, row] as const));
  const drawn =
    shape === "board" && boardBy !== undefined
      ? {
          ...baseDrawn,
          groups: baseDrawn.groups.map((grp) => ({
            ...grp,
            rows: grp.rows.map((row) => {
              const rowLook = byId.get(row.key);
              if (rowLook === undefined) return row;
              const laneVal = boardLaneValue(rowLook, boardBy);
              return {
                ...row,
                values: { ...row.values, state: laneVal },
                can: {
                  ...row.can,
                  states: look.lanes.flatMap((lane) =>
                    lane.value !== null &&
                    avalonBoardDrop(effectiveBlock, boardBy, rowLook, lane.value)._tag !== "no"
                      ? [lane.value]
                      : [],
                  ),
                },
              };
            }),
          })),
        }
      : baseDrawn;

  const count = block.count;
  // A few records on a record's page, or a single one anywhere, are read at a glance: narrowing
  // them is only noise unless active.
  const narrows =
    state.still !== true &&
    (searching ||
      narrowed ||
      views.saved.length > 0 ||
      ask.sort !== undefined ||
      ask.group !== undefined ||
      block.count > (props.about === undefined ? 1 : GLANCE));
  const total =
    shape === "table" || look.total === null || props.said.has(look.total) ? null : look.total;
  const empty = look.rows.length === 0 && !narrowed && failed === null;
  // On a record's page an empty list is one line, so the record's own fields stay in sight.
  const quiet = empty && props.about !== undefined && tabs === undefined;
  // With nothing in it and its one way in already on the page, it has nothing to say there.
  const spare = quiet && (look.add === null || props.addShown);
  const nothing = empty && (tabs?.lists.every((one) => one.count === 0) ?? true);

  const search = (
    <InputGroup>
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        size="sm"
        autoFocus={tabs === undefined}
        type="search"
        aria-label={gt`Search ${look.label}`}
        placeholder={gt`Search`}
        value={ask.search ?? ""}
        onChange={(event) => views.setQuery({ ...ask, search: event.currentTarget.value })}
      />
    </InputGroup>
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
            if (searching) views.setQuery(rest);
            setSearching(!searching);
          }}
        >
          <SearchIcon />
        </Button>
      )}
      {narrows ? (
        <EngineListFilter
          block={effectiveBlock}
          space={livePlace?.space}
          query={ask}
          onChange={views.setQuery}
          onLinkLabel={(id, title) =>
            setLinkLabels((prev) => (prev[id] === title ? prev : { ...prev, [id]: title }))
          }
          host={host}
          showControls={state.still !== true}
        />
      ) : null}
      {views.live && host.made !== true && narrows ? (
        <EngineViewsMenu
          label={look.label}
          saved={views.saved}
          active={views.activeView}
          dirty={views.dirty}
          canShare={views.canShare}
          disabled={!host.online || !host.may}
          saving={views.saving}
          problem={views.saveProblem}
          onClearProblem={views.clearSaveProblem}
          onPick={views.applyView}
          onSave={views.saveView}
          onDelete={views.deleteView}
        />
      ) : null}
      {empty ? null : (
        <ViewSwitch
          block={drawn.block}
          kit={{ m }}
          quiet={props.about !== undefined && !narrows}
          view={{
            views: views.views as ReadonlyArray<AvalonEngineViewMode>,
            shown: shape,
            pick: (next) => views.setView(next),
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
      {livePlace === undefined || host.made === true || quiet ? null : (
        <EngineListMenu
          target={host.target}
          space={props.space}
          zone={host.zone}
          online={host.online}
          may={host.may}
          kind={block.kind}
          list={avalonExportList(livePlace, block, ask)}
          exportOnly={props.about !== undefined}
        />
      )}
    </>
  );

  if (spare) return null;
  return (
    <section
      className="group/block @container/block flex min-w-0 flex-col gap-3"
      data-avalon-block={look.id}
      data-avalon-layout={shape}
      aria-busy={loading || undefined}
      onPointerDown={hold}
    >
      {tabs === undefined ? (
        <>
          <BlockHeader
            block={drawn.block}
            count={count}
            total={total}
            tools={<div className="flex min-w-0 flex-wrap items-center gap-1.5">{tools}</div>}
          />
          {searching ? search : null}
        </>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="max-w-full min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
            <ToggleGroup
              aria-label={gt`Lists`}
              value={[tabs.current]}
              onValueChange={(value) => {
                const [next] = value;
                if (next !== undefined)
                  tabs.pick(next, ask.search === undefined ? {} : { search: ask.search });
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
          {/* They go to the next line together, or not at all. */}
          <div className="flex min-w-0 flex-1 basis-80 flex-wrap items-center gap-1">
            <div className="min-w-24 flex-1">
              {state.still === true || (nothing && ask.search === undefined) ? null : search}
            </div>
            {total === null ? null : (
              <Amount text={total} className="text-sm font-semibold text-foreground" />
            )}
            {tools}
          </div>
        </div>
      )}
      <EngineFilterChips
        block={effectiveBlock}
        query={ask}
        host={host}
        linkLabels={linkLabels}
        onChange={views.setQuery}
      />
      {look.same.length === 0 ? null : (
        <p className="flex min-w-0 flex-wrap gap-x-4 text-xs text-muted-foreground">
          {look.same.map((cell) => (
            <span key={cell.name}>
              {cell.label}: <Amount quiet text={cell.text ?? ""} />
            </span>
          ))}
        </p>
      )}
      {fresh === 0 && !moved ? null : (
        <div className="flex justify-center">
          <Button size="xs" variant="outline" onClick={showNew}>
            {fresh === 0 ? gt`Show the latest` : gt`${fresh} new`}
          </Button>
        </div>
      )}
      {failed !== null ? (
        <div className="flex flex-col items-start gap-3">
          <Alert variant="error">
            <AlertDescription>{failed.problem}</AlertDescription>
          </Alert>
          {failed.retry ? (
            <Button size="sm" variant="outline" onClick={retry}>
              {m(AVALON_RETRY)}
            </Button>
          ) : null}
        </div>
      ) : quiet ? null : look.rows.length === 0 ? (
        <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
          <p>{narrowed ? gt`No ${views.many} match.` : look.empty}</p>
          {narrowed ? (
            <Button size="sm" variant="outline" onClick={views.clearNarrowing}>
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
        </div>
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
      {more === null ? null : (
        <div className="flex items-center justify-center pt-1">
          <Button
            size="xs"
            variant="outline"
            disabled={loading || !host.online}
            aria-busy={loading}
            onClick={more}
          >
            {m(AVALON_SPACE_COPY.showMore)}
          </Button>
        </div>
      )}
    </section>
  );
}

function isSettableLane(block: AvalonEngineListBlock, name: string): boolean {
  const column = block.columns.find((one) => one.name === name);
  if (column === undefined) return false;
  if (name === "stage") return block.can.some((one) => one.to !== undefined);
  if (!column.editable) return false;
  const { type } = column;
  return type._tag === "choice" || ((type._tag === "person" || type._tag === "link") && !type.many);
}

function boardLaneValue(row: AvalonRowLook, by: string): string | null {
  const raw = row.row.cells[by];
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") return raw;
  if (typeof raw === "object") {
    if (raw._tag === "people") return raw.who[0]?.id ?? null;
    if (raw._tag === "links") return raw.to[0]?.id ?? null;
  }
  return null;
}

function dateLanesOf(
  rows: ReadonlyArray<AvalonRowLook>,
  block: AvalonEngineListBlock,
  field: string,
  context: AvalonLookContext,
  now: number,
  zone: string | undefined,
  noDateLabel: string,
): ReadonlyArray<AvalonLaneLook> {
  const byDay = new Map<string, Array<AvalonRowLook>>();
  for (const row of rows) {
    const raw = row.row.cells[field];
    const day = typeof raw === "string" && raw.length >= 10 ? raw.slice(0, 10) : "";
    byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const format = (value: string) =>
    value === ""
      ? noDateLabel
      : ISO_DAY.test(value)
        ? avalonWorkDueLabel(value, new Date(now), zone ?? null)
        : value;
  const serverGroups = block.groups ?? [];
  const keys =
    serverGroups.length > 0
      ? serverGroups.map((g) => ({ value: g.value, count: g.count, total: g.total }))
      : [...byDay.keys()]
          .toSorted((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
          .map((value) => ({ value, count: byDay.get(value)?.length ?? 0, total: undefined }));
  return keys.map(({ value, count, total }) => ({
    value: value === "" ? null : value,
    label: format(value),
    count,
    total: total === undefined ? null : avalonCellText({ _tag: "money" }, total, context),
    rows: byDay.get(value) ?? [],
    folded: false,
  }));
}
