import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_ENGINE_SEARCH_MAX } from "@t3tools/client-runtime/avalon/engine/search";
import {
  avalonGlance,
  avalonRowName,
  type AvalonLookContext,
  type AvalonRowLook,
  type AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { avalonExportList } from "@t3tools/client-runtime/avalon/engine/transfer";
import {
  avalonColumnFields,
  avalonColumnForget,
  avalonColumnKey,
  avalonColumnLeft,
} from "@t3tools/client-runtime/avalon/engine/column";
import {
  AVALON_MANY_COPY,
  AVALON_MANY_NONE,
  avalonManyHas,
  avalonManyHeld,
  avalonManyHold,
  avalonManyPick,
  avalonManyToggle,
  type AvalonManyChosen,
  type AvalonManyHeld,
} from "@t3tools/client-runtime/avalon/engine/many";
import { avalonViewLook } from "@t3tools/client-runtime/avalon/engine/viewLook";
import {
  avalonBoardDrop,
  avalonBoardLane,
  type AvalonListQuery,
} from "@t3tools/client-runtime/avalon/engine/lists";
import { avalonStagesOf } from "@t3tools/client-runtime/avalon/engine/act";
import type { AvalonEngineCard, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineViewMode } from "@t3tools/contracts/avalonEngineViews";
import { useGT, useMessages } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { cn } from "../../lib/utils";
import { BlockHeader } from "../space/BlockHeader";
import { ListBoard } from "../space/ListBoard";
import { ListCalendar } from "../space/ListCalendar";
import { ListRows } from "../space/ListRows";
import { ListTable } from "../space/ListTable";
import { ViewSwitch } from "../space/ViewSwitch";
import { Amount } from "../space/values";
import { EngineMore, engineRowTick } from "./EngineBlocks";
import { EngineColumn } from "./EngineColumn";
import { EngineFound } from "./EngineFound";
import { EngineFilterChips, EngineListFilter } from "./EngineListFilter";
import { SpaceRowSkeletons } from "../space/surfaces";
import { EngineViewsMenu } from "./EngineViewsBar";
import { engineBlockAhead, engineLaneCell, engineLaneOf } from "./engineAhead";
import { engineDrawn, type EngineShape, type useEngineKit } from "./engineDrawn";
import type { EngineHost, EngineListRead } from "./engineHost";
import { useEngineOpenRow } from "./engineRecordOpening";
import { useAvalonSpaceSearch } from "./engineSearchHooks";
import { useAvalonEngineViews } from "./avalonEngineViewsHooks";
import { EngineManyBar, EngineManyDialog } from "./EngineMany";
import { EngineTabRow } from "./EngineTabRow";
import { EngineListMenu } from "./EngineTransferMenu";
import type { EngineActs } from "./useEngineActs";

/** This many rows are read at a glance, on a page and on a record's page. */
const GLANCE = { page: 5, record: 8 };

/** The lists this one shares its place with. */
export interface EngineTabs {
  readonly row: Pick<AvalonTabsLook, "lists">;
  /** Those that come first where few fit, settled as the page opened. */
  readonly held: ReadonlyArray<string> | undefined;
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
  /** A pane, a record, or a page with a record open beside it. */
  readonly narrow: boolean;
  /** The record open beside it. */
  readonly openId?: string | null;
  /** The page's own button already adds one of these. */
  readonly addShown: boolean;
  /** What the page's own figures already say, so a list's total doesn't say it again. */
  readonly said: ReadonlySet<string>;
  readonly tabs?: EngineTabs | undefined;
  /** The record just added here, which is brought into sight. */
  readonly landed?: string | undefined;
  /** How many rows it starts with among the other parts of a record's page. */
  readonly glance?: number | undefined;
  /** On a record's page, whether it is all there is to it now. */
  readonly alone?: boolean;
  /** Opens it as the one list of the page. */
  readonly onShowAll?: (() => void) | undefined;
  /** Whether a search is on in it, which the totals above it don't follow. */
  readonly onSearching?: ((searching: boolean) => void) | undefined;
  /** It holds what a number counts, so it is searched alone and no view of it is kept. */
  readonly behind?: boolean;
}) {
  const { state, host, acts, tabs, onSearching } = props;
  const gt = useGT();
  const m = useMessages();
  const [unfolded, setUnfolded] = useState(false);
  const [searching, setSearching] = useState(props.state.query.search !== undefined);
  const [linkLabels, setLinkLabels] = useState<Readonly<Record<string, string>>>({});

  const [chosen, setChosen] = useState<AvalonManyHeld>();
  const [changing, setChanging] = useState(false);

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

  const columnKey =
    livePlace === undefined
      ? null
      : avalonColumnKey(host.target, livePlace, state.block.id, host.scope ?? host.me, views.query);
  const [filling, setFilling] = useState(() => avalonColumnLeft(columnKey));
  const read = views.live ? views.block : state.block;
  const matched = views.live ? views.matched : true;
  const board = views.view === "board";
  const { group: asked } = views.query;
  const lanedBy = board
    ? avalonBoardLane(read, asked, views.boardBy)
    : asked === null || views.view === "calendar"
      ? undefined
      : (asked ?? read.by);
  const block = engineBlockAhead(read, lanedBy, acts.ahead);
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

  const typed = ask.search ?? "";
  const isSearching = typed.trim() !== "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells its page, as a saved view turns a search on or off too, not only what is typed here
  useEffect(() => {
    if (!isSearching) return;
    onSearching?.(true);
    return () => onSearching?.(false);
  }, [isSearching, onSearching]);
  const searchesSpace =
    host.made !== true &&
    props.about === undefined &&
    props.behind !== true &&
    state.still !== true &&
    views.live;
  const found = useAvalonSpaceSearch(
    searchesSpace ? host.target : null,
    props.space.space,
    typed,
    state.seq ?? 0,
  );

  const picking = chosen !== undefined && livePlace !== undefined && matched;
  const picked = avalonManyHeld(ask, chosen);
  const choose = (what: AvalonManyChosen) => setChosen(avalonManyHold(ask, what));

  // Records are chosen from rows: a board's cards move and a calendar's days repeat them.
  const shape: EngineShape = picking && views.view !== "table" ? "rows" : views.view;
  const {
    block: effectiveBlock,
    boardBy,
    group,
    look,
  } = avalonViewLook({ ...views, block }, props.context, {
    about: props.about,
    undated: gt`No date`,
  });

  const openRow = useEngineOpenRow(host, look);
  const landed = look.rows.find((row) => row.id === props.landed)?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the page to a record just added, once its row is drawn
  useEffect(() => {
    if (landed !== undefined)
      document
        .querySelector(`[data-avalon-row="${CSS.escape(landed)}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [landed]);

  const glance = picking || props.glance === undefined ? null : avalonGlance(look, props.glance);
  // A record just added is never left behind the button.
  const cut =
    landed !== undefined && glance?.rows.every((row) => row.id !== landed) ? null : glance;

  // Its own matches come whole before what the Space's other lists hold.
  const inSight = new Set(block.rows.map((row) => row.id));
  const elsewhere =
    picking || loading || more !== null || failed !== null
      ? []
      : found.hits.filter((hit) => !inSight.has(hit.id));

  const folded = look.lanes.filter((lane) => lane.folded && lane.count > 0);
  const lastOpen = look.lanes.findLast((lane) => !lane.folded);
  const blocked = !host.online || !host.may || acts.busy !== null;

  const boxOf = (row: AvalonRowLook) => (
    <Checkbox
      checked={avalonManyHas(picked, row.id)}
      aria-label={m(AVALON_MANY_COPY.select(avalonRowName(row)))}
      onCheckedChange={() => choose(avalonManyToggle(picked, row.id))}
      onClick={(event) => event.stopPropagation()}
    />
  );
  const stages = avalonStagesOf(props.space, block.kind, block);
  // With a record open, its own page is where things are done.
  const menuless = props.narrow && props.about === undefined;
  const menuOf = (row: AvalonRowLook) => {
    if (menuless) return null;
    const tick = row.lead._tag === "tick" ? row.lead.run : null;
    // A row carries only the fields its list shows, so changing one is done on its own page.
    const can = row.can.filter((one) => one !== tick && one.id !== "edit");
    return can.length === 0 || host.made === true ? null : (
      <EngineMore
        title={avalonRowName(row)}
        can={can}
        row={row.row}
        stages={stages}
        disabled={blocked || acts.ahead(row.row) !== null}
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
    look: cut ?? look,
    shape,
    kit: props.kit,
    group,
    unfolded,
    opener: (row) => () => (picking ? choose(avalonManyToggle(picked, row.id)) : openRow(row.row)),
    move: async (row, to) => {
      const drop = avalonBoardDrop(effectiveBlock, boardBy, row, to === "" ? null : to);
      if (drop._tag === "ask") {
        await acts.run(drop.doable, row.row);
        return true;
      }
      if (drop._tag !== "send" || boardBy === undefined) return false;
      const lane = look.lanes.find((one) => (one.value ?? "") === to);
      const by = block.columns.find((one) => one.name === boardBy);
      const cell = engineLaneCell(by, to === "" ? null : to, lane?.label ?? "");
      const done = stages.find((one) => one.id === to)?.done === true;
      const ends = boardBy === "stage" && done !== (row.row.done === true);
      return acts.send([drop.command], row.row, {
        ahead: {
          cells: { [boardBy]: cell },
          ...(boardBy === "stage" ? { stage: to } : {}),
          ...(ends ? { done } : {}),
        },
      });
    },
    slots: {
      control: picking ? boxOf : (row) => engineRowTick(row, acts),
      end: picking ? () => null : menuOf,
      lane: foldedAfter,
      choosing: picking,
      saving: (row) => acts.busy === row.id || acts.ahead(row.row) !== null,
    },
  });

  // Refine board lane values (including links) and droppable states via avalonBoardDrop.
  const byId = new Map(look.rows.map((row) => [row.id, row] as const));
  const drawn =
    shape === "board" && boardBy !== undefined
      ? {
          ...baseDrawn,
          kit: { ...baseDrawn.kit, mayChange: acts.may },
          groups: baseDrawn.groups.map((grp) => ({
            ...grp,
            rows: grp.rows.map((row) => {
              const rowLook = byId.get(row.key);
              if (rowLook === undefined) return row;
              const laneVal = engineLaneOf(rowLook.row, boardBy);
              return {
                ...row,
                values: { ...row.values, state: laneVal },
                can: {
                  ...row.can,
                  states: look.lanes.flatMap((lane) =>
                    lane.value !== null &&
                    acts.ahead(rowLook.row) === null &&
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
  const knownCount = matched ? block.count : state.block.count;
  // Narrowing a few rows is only noise unless active.
  const narrows =
    state.still !== true &&
    (searching ||
      narrowed ||
      views.saved.length > 0 ||
      ask.sort !== undefined ||
      ask.group !== undefined ||
      knownCount > (props.about === undefined ? GLANCE.page : GLANCE.record));
  // One search goes through all of a Space's lists, so a short one doesn't hide it.
  const held = tabs?.row.lists.reduce((all, one) => all + one.count, 0) ?? 0;
  const searches = narrows || (searchesSpace && held > GLANCE.page);
  const total =
    shape === "table" || look.total === null || props.said.has(look.total) ? null : look.total;
  const coming = (block.later === true || !matched) && failed === null;
  const empty = look.rows.length === 0 && !narrowed && !coming && failed === null;
  // On a record's page an empty list is one line, so the record's own fields stay in sight.
  const quiet = empty && props.about !== undefined && tabs === undefined;
  // With nothing in it and its one way in already on the page, it has nothing to say there.
  const spare = quiet && (look.add === null || props.addShown);

  const search = (
    <InputGroup>
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        size="sm"
        autoFocus={ask.search === undefined}
        type="search"
        maxLength={AVALON_ENGINE_SEARCH_MAX}
        aria-label={gt`Search ${look.label}`}
        placeholder={gt`Search`}
        value={ask.search ?? ""}
        onChange={(event) => views.setQuery({ ...ask, search: event.currentTarget.value })}
      />
    </InputGroup>
  );

  // A record's page is about that record: many at once are changed in the Space's own lists.
  const many = host.saved !== undefined && matched && !empty && props.about === undefined;
  const list =
    livePlace === undefined || !matched ? undefined : avalonExportList(livePlace, block, ask);
  const tools = picking ? (
    <EngineManyBar
      chosen={picked}
      total={count}
      disabled={blocked}
      onChoose={choose}
      onChange={() => setChanging(true)}
      onClose={() => setChosen(undefined)}
    />
  ) : (
    <>
      {!searches ? null : (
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
      {views.live && host.made !== true && props.behind !== true && narrows ? (
        <EngineViewsMenu
          label={look.label}
          spaceName={props.space.name}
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
      {list === undefined ||
      host.made === true ||
      quiet ||
      (props.about !== undefined && props.alone !== true) ? null : (
        <EngineListMenu
          target={host.target}
          space={props.space}
          zone={host.zone}
          online={host.online}
          may={host.may}
          list={list}
          onSelect={many ? () => choose(AVALON_MANY_NONE) : undefined}
          fields={many ? avalonColumnFields(block, look.titleColumn) : []}
          onFill={setFilling}
        />
      )}
    </>
  );

  const column = block.columns.find((one) => one.name === filling);
  if (column !== undefined && livePlace !== undefined && columnKey !== null)
    return (
      <EngineColumn
        key={JSON.stringify([columnKey, column.name])}
        draftKey={columnKey}
        host={host}
        place={livePlace}
        block={block}
        column={column}
        query={ask}
        seq={state.seq ?? 0}
        context={props.context}
        onClose={() => {
          avalonColumnForget(columnKey, column.name);
          setFilling(undefined);
        }}
      />
    );
  if (spare) return null;
  return (
    <section
      className={cn(
        "group/block @container/block flex min-w-0 flex-col gap-3",
        // A number drawn from several kinds needn't say which of them it has nothing of.
        props.behind === true && empty && "group-has-[>[data-avalon-holds]]/canvas:hidden",
      )}
      data-avalon-block={look.id}
      data-avalon-holds={props.behind === true && look.rows.length > 0 ? "" : undefined}
      data-avalon-layout={shape}
      aria-busy={loading || undefined}
      onPointerDown={hold}
    >
      {tabs === undefined ? (
        <BlockHeader
          block={drawn.block}
          {...(count === 0 ? {} : { count })}
          total={total}
          tools={<div className="flex min-w-0 flex-wrap items-center gap-1.5">{tools}</div>}
        />
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <EngineTabRow
            tabs={tabs.row}
            held={tabs.held}
            current={tabs.current}
            narrow={props.narrow}
            count={count}
            onPick={(next) =>
              tabs.pick(next, ask.search === undefined ? {} : { search: ask.search })
            }
          />
          {/* They go to the next line together, or not at all. */}
          <div className="ms-auto flex min-w-0 flex-wrap items-center gap-1.5">
            {total === null ? null : (
              <Amount text={total} className="text-sm font-semibold text-foreground" />
            )}
            {tools}
          </div>
        </div>
      )}
      {searching || ask.search !== undefined ? search : null}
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
              {cell.label === "" ? null : `${cell.label}: `}
              <Amount quiet text={cell.text ?? ""} />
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
      ) : coming ? (
        <SpaceRowSkeletons rows={count > 0 ? Math.min(count, 5) : 3} />
      ) : quiet || (elsewhere.length > 0 && look.rows.length === 0) ? null : found.waiting &&
        look.rows.length === 0 ? (
        <SpaceRowSkeletons rows={2} />
      ) : look.rows.length === 0 ? (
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
            !picking && !menuless && look.rows.some((row) => row.can.length > 0)
              ? (row) => drawn.slots?.end?.(row)
              : undefined
          }
        />
      ) : (
        <ListRows {...drawn} />
      )}
      {searchesSpace && typed.trim() !== "" && elsewhere.length > 0 ? (
        <EngineFound
          hits={elsewhere}
          more={found.more}
          kind={block.kind}
          context={props.context}
          space={look.rows.length === 0 ? null : props.space.name}
          openId={props.openId ?? null}
          onOpen={(hit) => host.open({ id: hit.id, kind: hit.kind })}
        />
      ) : null}
      {!changing || livePlace === undefined || list === undefined ? null : (
        <EngineManyDialog
          host={host}
          space={livePlace.space}
          pick={avalonManyPick(livePlace.space, list, picked)}
          onSaved={() => {
            setChanging(false);
            setChosen(undefined);
          }}
          onClose={() => setChanging(false)}
        />
      )}
      {cut !== null ? (
        <div className="flex items-center justify-center pt-1">
          <Button size="xs" variant="outline" onClick={props.onShowAll}>
            {m(AVALON_SPACE_COPY.showAll)}
          </Button>
        </div>
      ) : more === null || failed !== null ? null : (
        <ListEnd
          loading={loading}
          disabled={!host.online}
          auto={shape === "rows" || shape === "table"}
          onReach={more}
        />
      )}
    </section>
  );
}

/** The end of a list that holds more: coming near it asks for the rest, or a tap does. */
function ListEnd(props: {
  readonly loading: boolean;
  readonly disabled: boolean;
  /** Not on a board or a calendar: what comes may be in a lane or a month out of sight, so the end stays near. */
  readonly auto: boolean;
  readonly onReach: () => void;
}) {
  const m = useMessages();
  const end = useRef<HTMLDivElement>(null);
  const idle = !props.loading && !props.disabled;
  const watches = idle && props.auto;
  const reach = useEffectEvent(props.onReach);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the scroll position, which only the browser knows
  useEffect(() => {
    if (!watches || end.current === null) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((one) => one.isIntersecting)) reach();
      },
      { rootMargin: "400px" },
    );
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [watches]);
  return (
    <div ref={end} className="flex items-center justify-center pt-1">
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={!idle}
        aria-busy={props.loading}
        onClick={props.onReach}
      >
        {m(AVALON_SPACE_COPY.showMore)}
      </Button>
    </div>
  );
}
