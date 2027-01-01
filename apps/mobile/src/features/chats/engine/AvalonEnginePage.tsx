import type { LegendListRef } from "@legendapp/list/react-native";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonActDoes,
  avalonActEnds,
  avalonStagesOf,
  avalonActIdle,
  avalonActLooks,
  avalonActLabel,
  avalonActSays,
} from "@t3tools/client-runtime/avalon/engine/act";
import {
  avalonEngineDay,
  avalonEngineNow,
  avalonEngineTime,
  avalonZoneBeside,
} from "@t3tools/client-runtime/avalon/engine/cells";
import { avalonFormCommand } from "@t3tools/client-runtime/avalon/engine/forms";
import {
  AVALON_MANY_NONE,
  avalonManyHas,
  avalonManyHeld,
  avalonManyHold,
  avalonManyPick,
  avalonManyToggle,
  type AvalonManyChosen,
  type AvalonManyHeld,
} from "@t3tools/client-runtime/avalon/engine/many";
import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import {
  avalonExportList,
  avalonImportKinds,
  type AvalonExportList,
} from "@t3tools/client-runtime/avalon/engine/transfer";
import {
  AVALON_PRINT_COPY,
  avalonPrintLabel,
  avalonPrintsPlaced,
} from "@t3tools/client-runtime/avalon/engine/prints";
import { AVALON_ENGINE_NOTES_COPY } from "@t3tools/client-runtime/avalon/engine/notes";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_PINS_COPY } from "@t3tools/client-runtime/avalon/avalonPins";
import type {
  AvalonLookContext,
  AvalonPageLook,
  AvalonRowLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonOneAdd,
  avalonTabActs,
  avalonUnused,
  spaceLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import {
  useAvalonBehind,
  type AvalonBehindState,
} from "@t3tools/client-runtime/avalon/engine/behind";
import { avalonPanelShown } from "@t3tools/client-runtime/avalon/engine/panel";
import { avalonShortList, avalonStack } from "@t3tools/client-runtime/avalon/engine/stack";
import {
  useAvalonPageTabs,
  type AvalonLanded,
} from "@t3tools/client-runtime/avalon/engine/tabHooks";
import { avalonViewLook } from "@t3tools/client-runtime/avalon/engine/viewLook";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEnginePrintOption } from "@t3tools/contracts/avalonEnginePrints";
import { avalonWhenParts } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform, View } from "react-native";

import type { AppBarAction } from "../../../components/ui/AppBar.types";
import {
  AVALON_ACTION_ICONS,
  type AvalonBarAct,
  type AvalonBarChoice,
  type AvalonBarMenu,
} from "../components/avalonMenus";
import { AvalonPanel } from "../components/AvalonPanel";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { GroupHeading, GroupSlice } from "../../../components/ui/RecordRow";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { TimeMark } from "../../../components/ui/TimeMark";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { AppText as Text } from "../../../components/ui/AppText";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../components/AvalonAppBar";
import { AvalonLoaded, AvalonRow, AvalonRowList } from "../components/avalonRowMotion";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { AvalonTabChips } from "../components/AvalonTabChips";
import { AvalonKeyboardRoom } from "../components/AvalonKeyboardRoom";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { avalonOverlayBottom, avalonTabFoot, useAvalonTab } from "../components/AvalonTab";
import { useAvalonTextGrows } from "../components/avalonTextGrows";
import { avalonHaptics } from "../avalonHaptics";
import { EngineHead, EngineRecord } from "./EngineBlocks";
import { useAvalonSendPage } from "./EnginePrint";
import { EngineListHead } from "./EngineListHead";
import { engineListMenu, engineListMenus, type EngineListAsk } from "./engineListMenu";
import { EngineFilterSheet, EngineLinkFilterSheet, EngineViewSheet } from "./EngineListSheets";
import {
  EngineListStates,
  type EngineLists,
  type EngineListState,
  type EnginePlace,
} from "./EngineLists";
import { enginePracticeEnabled } from "./useEngineBuild";
import { EngineManyBar, EngineManySheet, stepNow, useMayChangeMany } from "./EngineMany";
import { EnginePinSheet } from "./EnginePin";
import { EngineNoteBox, EngineTalkSheet } from "./EngineNotes";
import { EngineBoard, EngineRow, type EngineRowActs } from "./EngineRows";
import { EngineAnswerSheet, EngineMovesSheet } from "./EngineSheets";
import {
  engineActs,
  engineLocale,
  enginePageItems,
  engineRecordRequiredFields,
  type EngineItem,
  type EngineMove,
} from "./enginePage";
import {
  engineEarlySearch,
  engineFindsKind,
  engineReturnSearch,
  engineSearchTargets,
  engineSectionSearchChip,
  engineTabSearch,
} from "./engineQuery";
import { engineStageOf, engineStepSays, engineStepWay, type EngineBefore } from "./engineUndo";
import { useEngineActs, type EngineSend } from "./useEngineActs";
import { useEngineKept } from "./useEngineKept";
import { useAvalonHomeCurrency } from "../state/useAvalonMoney";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../state/useAvalonWork";
import type { EnginePlaceBar } from "./useEnginePlace";
import { EngineFoundRow } from "./EngineSearchHits";
import { EngineStream, useEngineStream } from "./EngineStream";
import { useAvalonSpaceSearch, useEngineSearch, type EngineSearchWords } from "./useEngineSearch";

export interface AvalonEnginePageProps {
  readonly page: AvalonEnginePageView;
  readonly zone: string | null;
  readonly onBack?: (() => void) | undefined;
  readonly target: AvalonWorkTarget;
  /** Where its lists are narrowed and read on; null for a draft. */
  readonly place: EnginePlace | null;
  readonly noticeSpace?: string | undefined;
  readonly send: EngineSend;
  readonly onOpen: (row: Pick<AvalonEngineRow, "id" | "kind">) => void;
  readonly onOpenFile: (id: string, name: string) => void;
  /** Opens the form for what an act asks. `only` narrows a change to one field. */
  readonly onForm: (doable: AvalonEngineDoable, row: AvalonEngineRow | null, only?: string) => void;
  /** The tabs over the page, and the name of the Space that holds this one. */
  readonly bar: EnginePlaceBar | null;
  /** Opens the PDF print sheet for this record. */
  readonly onPrint?: ((option: AvalonEnginePrintOption) => void) | undefined;
  /** Takes out a list as it is narrowed now, or everything here when it names none. */
  readonly onExport?: ((list: AvalonExportList | null) => void) | undefined;
  /** Brings a spreadsheet's rows into this Space, starting on the kind its first list holds. */
  readonly onImport?: ((kind: string | undefined) => void) | undefined;
  /** Types one field down a list as its reader has it now. */
  readonly onFill?:
    | ((list: { readonly block: string; readonly query: AvalonViewQuery }, field: string) => void)
    | undefined;
  /** The record just added to it. */
  readonly landed?: AvalonLanded | null;
  /** It was waited for, so it fades in where its placeholder stood. */
  readonly waited?: boolean;
  /** Typed in its bar while it was waited for. */
  readonly early?: EngineSearchWords;
  readonly pull?: { readonly refreshing: boolean; readonly onRefresh: () => void };
  /** Over the page: what is old, offline or being reconnected. */
  readonly notice?: ReactNode;
  /** `notice` says the page is old or offline, so one list opened by itself says it too. */
  readonly stale?: boolean;
  /** A draft's page holds made-up records: it can be looked round, and nothing in it is saved. */
  readonly draft?: ReactNode;
  /** Floats over the page: the way back from the last change. */
  readonly over?: ReactNode;
  /** Owner-only Space management items folded into the bar's overflow menu. */
  readonly manage?: ReadonlyArray<AvalonBarAct>;
  /** Where its records come from, when a connected app fills them. */
  readonly source?: ReactNode;
  /** Opens that app, or this record there. */
  readonly openApp?: AvalonBarAct | null;
  /** Another way to add what the Space takes from people: right under adding one by hand. */
  readonly paid?: AvalonBarAct | null;
}

/** One person's page of a Space, whatever the Space is for. */
export function AvalonEnginePage(props: AvalonEnginePageProps) {
  const { names } = useAvalonWorkDirectory(props.target, props.place !== null);
  const currency = useAvalonHomeCurrency(props.target) ?? AVALON_NO_CURRENCY;
  const behind = useAvalonBehind(props.page);
  return (
    <EngineListStates
      page={props.page}
      behind={behind.lists}
      target={props.target}
      me={names.me ?? ""}
      place={props.place}
    >
      {(lists) => (
        <Page
          {...props}
          page={behind.page}
          behind={behind}
          lists={lists}
          me={names.me ?? null}
          people={names.people}
          currency={currency}
        />
      )}
    </EngineListStates>
  );
}

function Page(
  props: AvalonEnginePageProps & {
    readonly lists: EngineLists;
    /** The number pressed on it, whose records then stand where its lists do. */
    readonly behind: AvalonBehindState;
    readonly people: ReadonlyMap<string, string>;
    /** The reader. */
    readonly me: string | null;
    /** What an amount without a currency is in. */
    readonly currency: string;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { behind, draft, lists, onForm, onOpen, zone } = props;
  const { pressed } = behind;
  const now = avalonEngineNow(props.page.today, useNowMinuteMs(), zone ?? undefined);
  const acts = useEngineActs(async (commands, was) => {
    const said = await props.send(commands, was);
    // Rows stay still under a finger, but not past the change that finger just made.
    if (said._tag === "done") for (const state of lists.values()) state.showNew();
    return said;
  });
  const [holding, setHolding] = useState<Parameters<EngineRowActs["onHold"]> | null>(null);
  const [asking, setAsking] = useState<readonly [list: string, ask: EngineListAsk] | null>(null);
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(NO_NAMES);
  const [choosing, setChoosing] = useState<{
    readonly list: string;
    readonly held: AvalonManyHeld;
  } | null>(null);
  const [changing, setChanging] = useState(false);
  const [asksFor, setOpened] = useState<string | null>(null);
  const early = engineEarlySearch(props.page, props.early?.value ?? "");
  // One list holds the words itself.
  const [pageSearch, setPageSearch] = useState(lists.size > 1 ? early : "");
  const [allTotals, setAllTotals] = useState(false);
  const [pinning, setPinning] = useState(false);
  const mayMany = useMayChangeMany(props.target.environmentId);
  const bottomInset = useAvalonBottomInset() + useContentBottomInset();
  const tab = useAvalonTab();
  const overlayBottom = avalonOverlayBottom(tab, bottomInset);
  const grows = useAvalonTextGrows();
  const opened = props.page.blocks.some((block) => block.id === asksFor) ? asksFor : null;
  /** The lists the bar searches, past any that a saved view narrows by words of its own. */
  const searchedLists = (previous: string) =>
    engineSearchTargets({
      lists: [...lists.entries()].map(([id, state]) => ({
        id,
        query: state.query,
        savedSearch: state.activeView?.spec.search,
      })),
      opened,
      previous,
    }).flatMap((id) => lists.get(id) ?? []);
  const takeEarly = useEffectEvent(() => {
    if (!props.early?.value) return;
    props.early.onChange("");
    if (early === "") return;
    for (const state of searchedLists("")) state.setQuery({ ...state.query, search: early });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands what the native bar took before this page existed to the lists that mount with it
  useLayoutEffect(() => takeEarly(), []);
  // Under the Space's own row of tabs, its lists stand under each other.
  const hasTabs = props.page.about === undefined && props.bar !== null && props.bar.tabs.length > 0;
  const stacked = hasTabs && pressed === null;
  const closeOpened = () => {
    setOpened(null);
    const updates = engineReturnSearch(
      [...lists.entries()].map(([id, state]) => ({
        id,
        query: state.query,
        savedSearch: state.activeView?.spec.search,
      })),
      pageSearch,
    );
    for (const { id, query } of updates) lists.get(id)?.setQuery(query);
  };
  useHardwareBack(pressed !== null, () => {
    behind.clear();
    return true;
  });
  useHardwareBack(opened !== null, () => {
    closeOpened();
    return true;
  });
  useHardwareBack(holding !== null || acts.answer !== null || choosing !== null, () => {
    if (acts.answer !== null) {
      if (acts.busy === null) acts.clear();
      return true;
    }
    if (holding !== null) {
      setHolding(null);
      return true;
    }
    if (choosing !== null) {
      setChoosing(null);
      return true;
    }
    return false;
  });
  const blocks = props.page.blocks.map((block) =>
    block._tag === "list" ? (lists.get(block.id)?.block ?? block) : block,
  );
  const holds = blocks.some((block) => block._tag === "list" && block.rows.length > 0);
  // A number drawn from several kinds needn't say which of them it has nothing of.
  const isSpare = (block: (typeof blocks)[number]) => {
    const state = pressed !== null && holds ? lists.get(block.id) : undefined;
    return (
      state !== undefined &&
      state.block.rows.length === 0 &&
      state.block.later !== true &&
      !state.narrowed &&
      state.failed === null
    );
  };
  const page: AvalonEnginePageView = {
    ...props.page,
    blocks: blocks.filter((block) => !isSpare(block)),
  };
  const states = [...lists.values()];
  const singleList =
    opened !== null ? lists.get(opened) : states.length === 1 ? states[0] : undefined;
  const typed = singleList !== undefined ? (singleList.query.search ?? "") : pageSearch;
  const hold = () => {
    if (kept.keeps) return;
    for (const state of states) state.hold();
  };
  const fixed = (draft !== undefined && !enginePracticeEnabled(props.send)) || page.space.paused;
  const context: AvalonLookContext = {
    now,
    zone: zone ?? undefined,
    me: props.me ?? undefined,
    locale: engineLocale(locale),
    m,
  };
  // A list's first rows are the Space's own order: what its reader narrowed is behind its name.
  const plain = spaceLook(
    {
      ...page,
      blocks: props.page.blocks.map((block) =>
        block._tag === "list" && (block.later === true || block.stopped !== undefined)
          ? (lists.get(block.id)?.block ?? block)
          : block,
      ),
    },
    context,
  );
  const isShort = stacked && opened === null && typed.trim() === "" && avalonStack(plain).short;
  const base = spaceLook(page, context);
  const read: AvalonPageLook = avalonOneAdd({
    ...base,
    blocks: base.blocks.map((block) => {
      const state = block._tag === "list" ? lists.get(block.id) : undefined;
      return state === undefined
        ? block
        : // Records are chosen from rows: a board and a calendar show only some of a list at once.
          avalonViewLook(
            block.id === choosing?.list ? { ...state, view: "rows" } : state,
            context,
            {
              about: page.about?.row,
              undated: gt`No date`,
            },
          ).look;
    }),
  });
  const whole = isShort ? plain : read;
  const searching = typed.trim() !== "";
  const { held, look: newestLook } = avalonPanelShown(whole, { all: allTotals, searching });
  const tabs = useAvalonPageTabs(newestLook, page.seq, props.landed ?? null, stacked);
  const alone = newestLook.blocks.find((block) => block._tag === "list" && block.id === opened);
  const can = stacked && alone?._tag === "list" ? avalonTabActs(newestLook.can, alone) : tabs.can;
  // The words typed go through every list of the Space, not only the one that is open.
  const found = useAvalonSpaceSearch(
    draft === undefined && page.about === undefined ? props.target : null,
    page.space.space,
    typed,
    page.seq,
  );
  const clock = avalonWhenParts(now, zone ?? "UTC");
  const two = (value: number) => String(value).padStart(2, "0");
  const unused = draft === undefined ? avalonUnused(page, context) : null;
  const newestItems = enginePageItems(
    newestLook,
    {
      day: (day) => avalonEngineDay(day, context),
      zone: (day) => avalonZoneBeside(day, context),
      undated: gt`No date`,
    },
    `${clock.isoDay}T${two(clock.hour)}:${two(clock.minute)}`,
    {
      picked: tabs.picked,
      searching,
      narrowed: (id) => Boolean(lists.get(id)?.narrowed),
      keep: (id) => {
        const state = lists.get(id);
        return state !== undefined && (state.failed !== null || (state.loading && !state.matched));
      },
      // Choosing goes through the whole list.
      whole: choosing?.list,
      only: opened ?? undefined,
      stacked: stacked
        ? (list) => {
            const short = avalonShortList(list.block, context, props.landed?.id);
            return { ...short, from: list.from };
          }
        : undefined,
      found: {
        hits: found.hits,
        heading: m(AVALON_ENGINE_PAGE_COPY.alsoIn(page.space.name)),
        waiting: found.waiting,
      },
    },
  );

  const kept = useEngineKept({
    place: JSON.stringify([
      opened,
      pressed?.key,
      tabs.picked,
      allTotals,
      choosing?.list,
      states.map(({ query, view }) => [query, view]),
    ]),
    newest: { look: newestLook, items: newestItems },
    seq: page.seq,
    lists: states,
  });
  const { items, look } = kept.shown;
  const stays = kept.keeps ? new Set(newestItems.map((item) => item.id)) : null;
  const headIds = new Set(items.flatMap((item) => (item.kind === "head" ? [item.list.id] : [])));
  const search = (text: string) => {
    if (singleList !== undefined) {
      singleList.setQuery({ ...singleList.query, search: text });
      return;
    }
    const previous = pageSearch;
    setPageSearch(text);
    for (const state of searchedLists(previous)) state.setQuery({ ...state.query, search: text });
  };

  const onScreen = items
    .flatMap((item) =>
      item.kind === "head" || (item.kind === "section" && item.list.rows.length === 0)
        ? [item.list.id]
        : [],
    )
    .join();
  const listRef = useRef<LegendListRef>(null);
  /** A number was just pressed, and what it opened isn't in sight yet. */
  const toList = useRef(false);
  const headAt = items.findIndex((item) => item.kind === "head");
  const showList = useEffectEvent((key: string | undefined, index: number) => {
    if (!toList.current || key === undefined || index < 0) return;
    toList.current = false;
    void listRef.current?.scrollToIndex({ index, animated: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the records of a number just pressed, once their heading is an item of the list
  useEffect(() => showList(pressed?.key, headAt), [pressed?.key, headAt]);
  const openLists = useEffectEvent((ids: string) => {
    for (const id of ids.split(",")) {
      const state = lists.get(id);
      if (state === undefined) continue;
      state.open();
      if (singleList === undefined && pageSearch.trim() !== "") {
        const synced = engineTabSearch(
          { query: state.query, savedSearch: state.activeView?.spec.search },
          pageSearch,
        );
        if (synced !== null) state.setQuery(synced);
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for what a tab holds once it is open, tapped or turned to by what was just added
  useEffect(() => openLists(onScreen), [onScreen]);

  const typeOf = (name: string) =>
    page.blocks
      .flatMap((block) => (block._tag === "record" || block._tag === "list" ? block.columns : []))
      .find((column) => column.name === name)?.type;
  const before = (row: AvalonEngineRow, label: string): EngineBefore => ({
    title: row.title,
    label,
    row,
    stage: engineStageOf(row, page.about),
    can: [
      ...(page.about?.can ?? []),
      ...page.blocks.flatMap((block) => (block._tag === "list" ? block.can : [])),
    ],
    typeOf,
  });
  /** A move is told by where it left the record: "Done: Agree the plan". */
  const became = (doable: AvalonEngineDoable, row: AvalonEngineRow) =>
    doable.to === engineStageOf(row, page.about)
      ? gt`Saved`
      : (stagesOf(doable.kind).find((stage) => stage.id === doable.to)?.label ?? doable.label);
  /** Whether a record is ticked once this is done to it. */
  const ticks = (doable: AvalonEngineDoable | undefined) =>
    doable?.to === undefined
      ? null
      : stagesOf(doable.kind).find((stage) => stage.id === doable.to)?.done === true;
  /** Does something to a record: at once in its row, or on the page that is about it. */
  const save = async (
    title: string,
    command: AvalonEngineCommand,
    was: EngineBefore | undefined,
    on: boolean | null,
  ) => {
    if (was !== undefined && was.row.id !== page.about?.row.id)
      return acts.runRow(kept, on, title, [command], was);
    const done = await acts.run(title, [command], was);
    // Nothing is left on this page once the record it is about has gone.
    if (done && command.do === "reverse" && was !== undefined) props.onBack?.();
  };

  /** Asks first, with what only the record's own page says: how many it would add, what is still empty. */
  const ask = async (step: AvalonEngineDoable, row: AvalonEngineRow) => {
    const now = await acts.look(row.id, () =>
      stepNow(
        props.target.environmentId,
        { orgId: props.target.orgId, space: page.space.space, record: row.id },
        step.id,
        m,
      ),
    );
    if (now === null) return;
    if (avalonActIdle(now, engineStageOf(row, page.about)))
      return Dialog.alert(row.title, avalonActSays(now, m) ?? undefined);
    act(now.asks.length > 0 ? now : { ...now, confirm: true }, row);
  };
  const act = (doable: AvalonEngineDoable, row: AvalonEngineRow | null): void => {
    if (fixed) return;
    if (draft === undefined && avalonActLooks(doable) && row !== null) return void ask(doable, row);
    const way = engineStepWay(doable);
    if (way === "form") return onForm(doable, row);
    const made = avalonFormCommand(doable, {}, row ?? undefined);
    if (!made.ok || made.command === null) return;
    const { command } = made;
    const send = () =>
      void save(
        doable.label,
        command,
        row === null ? undefined : before(row, became(doable, row)),
        ticks(doable),
      );
    if (way === "now") return send();
    void Dialog.confirm({
      title: row?.title ?? doable.label,
      message: engineStepSays(doable, m, gt`You can't undo this yourself.`) ?? "",
      confirmText: doable.label,
      destructive: doable.id === "reverse",
      onConfirm: send,
    });
  };
  const set = (
    row: AvalonEngineRow,
    label: string,
    name: string,
    value: string | boolean | null,
    said = gt`Changed`,
  ) =>
    void save(
      label,
      { do: "edit", id: row.id, rev: row.rev, with: { [name]: value } },
      before(row, said),
      value === true || value === "yes" ? true : value === false || value === "no" ? false : null,
    );
  const pick = (row: AvalonRowLook, move: EngineMove) => {
    if (move.doable !== null) return act(move.doable, row.row);
    if (move.command !== null) {
      const to = row.can.find((one) => `do:${one.id}` === move.id);
      void save(
        move.label,
        move.command,
        before(row.row, to === undefined ? gt`Changed` : became(to, row.row)),
        ticks(to),
      );
    }
  };
  const choosingIn = choosing === null ? undefined : lists.get(choosing.list);
  const chosen =
    choosing === null || choosingIn === undefined
      ? AVALON_MANY_NONE
      : avalonManyHeld(choosingIn.query, choosing.held);
  const choose = (list: string, what: AvalonManyChosen) => {
    const state = lists.get(list);
    if (state !== undefined) setChoosing({ list, held: avalonManyHold(state.query, what) });
  };
  const listOf = ({ block, query }: EngineListState) =>
    avalonExportList(
      {
        space: page.space.space,
        screen: page.screen.id,
        ...(props.place?.record === undefined ? {} : { record: props.place.record }),
      },
      block,
      query,
    );
  const rowActs: EngineRowActs = {
    choosing:
      choosing === null
        ? undefined
        : {
            list: choosing.list,
            has: (id) => avalonManyHas(chosen, id),
            onToggle: (row) => choose(choosing.list, avalonManyToggle(chosen, row.id)),
          },
    busy: acts.busy,
    accepted: kept.of,
    onOpen: (row) => onOpen(row.row),
    onAct: (doable, row) => act(doable, row.row),
    onToggle: fixed
      ? null
      : (row, { label, name }, value) =>
          // A tick is told by what it says: "Booking page: Done".
          set(row.row, label, name, value, value === true || value === "yes" ? label : undefined),
    onHold: (list, row) => {
      if (fixed || draft !== undefined) return;
      avalonHaptics.longPress();
      setHolding([list, row]);
    },
  };

  const about = page.about ?? null;
  const live = about !== null && draft === undefined && props.place !== null;
  const stream = useEngineStream(props.target, live ? about.row.id : null, page.seq, now);
  const { back, main } = look.can;
  const pageRow = (doable: AvalonEngineDoable) =>
    about !== null && doable.id !== "add" && doable.kind === about.row.kind ? about.row : null;
  const isAdd = (doable: AvalonEngineDoable) => doable.id === "add";
  const stagesOf = (kind: string) => avalonStagesOf(page.space, kind);
  const ends = (doable: AvalonEngineDoable) =>
    avalonActEnds(doable, stagesOf(doable.kind).at(-1)?.id);
  const menuItem = (doable: AvalonEngineDoable) => ({
    id: `${doable.id}:${doable.kind}`,
    title: avalonActLabel(doable, m),
    icon: AVALON_ACTION_ICONS[avalonActDoes(doable, stagesOf(doable.kind), about?.stage)],
    disabled: avalonActIdle(doable, about?.stage),
    destructive: ends(doable),
    onPress: () => act(doable, pageRow(doable)),
  });
  // A Space's own page adds from its bar, as every other Space does; a record's page leads with its
  // next step under the title.
  const adds = about === null && !fixed ? engineActs(can).filter(isAdd) : [];
  const more = fixed
    ? []
    : about === null
      ? engineActs(look.can).filter((doable) => !isAdd(doable))
      : look.can.more;
  const [add] = adds;
  const paid = about === null && !fixed && props.paid != null ? [props.paid] : [];
  const under = adds.findIndex((doable) => doable.kind === page.space.ownMail) + 1 || adds.length;
  const addItems = [
    ...adds.slice(0, under).map(menuItem),
    ...paid,
    ...adds.slice(under).map(menuItem),
  ];
  const actions: ReadonlyArray<AppBarAction> =
    add === undefined || addItems.length > 1
      ? []
      : [
          {
            icon: "plus",
            accessibilityLabel: add.label,
            primary: true,
            onPress: () => act(add, null),
          },
        ];
  const printOptions =
    about === null || draft !== undefined || props.onPrint === undefined
      ? []
      : (about.prints ?? []);
  const kindLabel =
    about === null ? undefined : page.space.kinds.find((one) => one.kind === about.row.kind)?.one;
  const printAct = (option: AvalonEnginePrintOption) => ({
    id: `print:${option.id}`,
    title: avalonPrintLabel(option, printOptions.length === 1, kindLabel, m),
    icon: AVALON_ACTION_ICONS.print,
    onPress: () => props.onPrint?.(option),
  });
  const placedPrints = avalonPrintsPlaced(
    printOptions,
    about === null ? [] : stagesOf(about.row.kind),
    about?.stage,
  );
  const sending = useAvalonSendPage(props.target, {
    space: page.space.space,
    record: about?.row.id,
    option: placedPrints.button,
    seq: page.seq,
  });
  const [unsent, setUnsent] = useState<string | null>(null);
  const problem = acts.problem ?? unsent;
  // Sending holds the page too, so its own button gives way to that and waits in the menu.
  const printItems = (sending === null ? placedPrints.menu : printOptions).map(printAct);

  const { onExport, place } = props;
  const exportItems: ReadonlyArray<AvalonBarChoice> =
    onExport === undefined || place === null
      ? []
      : [
          ...states
            .filter(({ block }) => about === null || block.count > 0)
            .map((state) => ({
              id: `export:${state.block.id}`,
              title: state.block.label,
              disabled: !state.matched,
              onPress: () => {
                if (state.matched) onExport(listOf(state));
              },
            })),
          ...(about === null
            ? [
                {
                  id: "export:all",
                  title: gt`Everything in ${{ space: page.space.name }}`,
                  onPress: () => onExport(null),
                },
              ]
            : []),
        ];
  const { onImport } = props;
  const imports = avalonImportKinds(page.space).map((one) => one.kind);
  // A row brought in on a record's page wouldn't belong to that record, so it is offered only here.
  const importItems: ReadonlyArray<AvalonBarAct> =
    onImport === undefined || about !== null || fixed || imports.length === 0
      ? []
      : [
          {
            id: "import",
            title: gt`Import`,
            icon: AVALON_ACTION_ICONS.import,
            onPress: () =>
              onImport(states.map(({ block }) => block.kind).find((one) => imports.includes(one))),
          },
        ];
  /** Every linked record's name this page knows: those on the list's rows, and those picked here. */
  const linked = ({ block }: EngineListState) => {
    const names = new Map(picked);
    for (const row of block.rows)
      for (const cell of Object.values(row.cells))
        if (cell !== null && typeof cell === "object" && cell._tag === "links")
          for (const one of cell.to) if (one.id !== null) names.set(one.id, one.title);
    return names;
  };

  const searches =
    unused === null &&
    about === null &&
    props.place !== null &&
    page.blocks.some((block) => block._tag === "list");
  // A record's page is about that record: many at once are changed in the Space's own lists.
  const many = draft === undefined && !fixed && mayMany && about === null;
  const looks = items.flatMap((item) => {
    const state = item.kind === "head" ? lists.get(item.list.id) : undefined;
    if (item.kind !== "head" || state === undefined) return [];
    const { list } = item;
    return [
      {
        id: list.id,
        title: list.label,
        ...engineListMenu({
          list,
          state,
          people: props.people,
          picked: linked(state),
          currency: props.currency,
          onAsk: (one) => setAsking([list.id, one]),
          onSelect:
            !many || props.place === null
              ? undefined
              : () => {
                  if (state.matched) choose(list.id, AVALON_MANY_NONE);
                },
          onFill:
            !many || props.onFill === undefined
              ? undefined
              : (field) => {
                  if (state.matched) props.onFill?.({ block: list.id, query: state.query }, field);
                },
          spaceName: page.space.name,
          onConfirm: (request) => void Dialog.confirm(request),
          barSearch: searches ? typed : "",
          flatGroups: Platform.OS === "android",
          now: new Date(now),
          zone,
          today: clock.isoDay,
          fixed: draft !== undefined,
          onRecord: about !== null,
          gt,
          m,
        }),
      },
    ];
  });
  const menuOf = new Map(looks.map((one) => [one.id, one]));
  const lookItems = engineListMenus(looks);
  const grave = more.filter(ends);
  const actItems: ReadonlyArray<AvalonBarAct> = [
    ...more.filter((doable) => !ends(doable)).map(menuItem),
    ...printItems,
    ...(about === null || draft !== undefined
      ? []
      : [
          {
            id: "pin",
            title: m(AVALON_PINS_COPY.pinToChat),
            icon: AVALON_ACTION_ICONS.pin,
            onPress: () => setPinning(true),
          },
          ...(stream.talk === undefined
            ? []
            : [
                {
                  id: "talk",
                  title: m(AVALON_ENGINE_NOTES_COPY.talk),
                  icon: AVALON_ACTION_ICONS.askAgent,
                  onPress: stream.talk,
                },
              ]),
          {
            id: "changes",
            title: m(AVALON_ENGINE_PAGE_COPY.allChanges),
            icon: AVALON_ACTION_ICONS.history,
            selected: stream.all,
            onPress: () => stream.setAll(!stream.all),
          },
        ]),
    ...importItems,
    ...(exportItems.length === 0
      ? []
      : [
          { id: "export", title: gt`Export`, icon: AVALON_ACTION_ICONS.export, items: exportItems },
        ]),
    ...(props.openApp == null ? [] : [props.openApp]),
    ...(props.manage ?? []),
    ...(grave.length > 0 ? [{ id: "ends", inline: true, items: grave.map(menuItem) }] : []),
  ];
  // A Space's page is mostly looked through, and a record's is mostly acted on.
  const totalItems: ReadonlyArray<AvalonBarAct> =
    held === 0 || unused !== null
      ? []
      : [
          {
            id: "totals",
            title: m(AVALON_ENGINE_PAGE_COPY.allTotals),
            icon: AVALON_ACTION_ICONS.totals,
            selected: allTotals,
            onPress: () => setAllTotals(!allTotals),
          },
        ];
  const parts = (
    about === null ? [[...totalItems, ...lookItems], actItems] : [actItems, lookItems]
  ).filter((part) => part.length > 0);
  const moreItems =
    parts.length < 2
      ? parts.flat()
      : parts.map((part, at) => ({ id: `part:${at}`, inline: true, items: part }));
  const menus: ReadonlyArray<AvalonBarMenu> = [
    ...(addItems.length > 1 || (add === undefined && addItems.length > 0)
      ? [{ title: gt`Add`, icon: "plus" as const, primary: true, items: addItems }]
      : []),
    ...(moreItems.length > 0
      ? [
          {
            title: gt`More`,
            icon: "ellipsis" as const,
            items: moreItems,
            marked: props.manage?.some((item) => item.id === "review-update") === true,
          },
        ]
      : []),
  ];
  const bar = useEngineSearch(page.space.name, typed, search);

  const headButton = (doable: AvalonEngineDoable) => {
    const loading = acts.busy !== null && acts.doing === doable.label;
    return {
      id: `${doable.id}:${doable.kind}`,
      label: avalonActLabel(doable, m),
      loading,
      disabled: (acts.busy !== null && !loading) || avalonActIdle(doable, about?.stage),
      onPress: () => act(doable, pageRow(doable)),
    };
  };

  const draw = (item: EngineItem) => {
    switch (item.kind) {
      case "headline":
        return (
          <EngineHead
            title={about === null ? null : look.title}
            head={look.head}
            next={about === null || main === null || fixed ? null : headButton(main)}
            back={back === null || fixed ? null : headButton(back)}
            send={
              sending === null
                ? null
                : {
                    id: "send",
                    label: m(AVALON_PRINT_COPY.send),
                    loading: sending.busy,
                    disabled: false,
                    onPress: () => void sending.send().then(setUnsent),
                  }
            }
            print={
              placedPrints.button === null || sending !== null
                ? null
                : printAct(placedPrints.button)
            }
          />
        );
      case "block": {
        const block = look.blocks[item.at];
        if (block?._tag === "panel")
          return (
            <AvalonPanel
              look={block}
              top={page.about === undefined ? props.source : undefined}
              behind={
                draft === undefined && props.place !== null
                  ? {
                      pressed: pressed?.key ?? null,
                      press: (next) => {
                        toList.current = pressed?.key !== next.key;
                        behind.press(next);
                      },
                    }
                  : undefined
              }
            />
          );
        if (block?._tag !== "record") return null;
        const edit = fixed
          ? undefined
          : (page.about?.can.find((one) => one.id === "edit") ??
            (block.row.can.includes("edit")
              ? { id: "edit", kind: block.row.kind, label: gt`Change`, asks: [], confirm: false }
              : undefined));
        return (
          <EngineRecord
            record={block}
            acts={{
              target: draft === undefined ? props.target : null,
              busy: acts.busy !== null,
              required: engineRecordRequiredFields(edit),
              onSet:
                edit === undefined
                  ? null
                  : (name, value) => set(block.row, edit.label, name, value),
              onEdit: edit === undefined ? null : (name) => onForm(edit, block.row, name),
              onOpen: (id, kind) => onOpen({ id, kind }),
              onOpenFile: props.onOpenFile,
            }}
          />
        );
      }
      case "head": {
        const state = lists.get(item.list.id);
        if (state === undefined) return null;
        const head = (
          <EngineListHead
            list={item.list}
            tabs={item.tabs}
            held={item.tabs === null ? undefined : tabs.held[item.tabs.id]}
            onTab={tabs.pick}
            state={state}
            chosen={menuOf.get(item.list.id)?.chosen ?? []}
            now={new Date(now)}
            zone={zone}
            said={said}
            fixed={draft !== undefined}
          />
        );
        if (pressed === null || item.id !== items[headAt]?.id) return head;
        return (
          <View className="gap-2">
            <View className="min-h-11 flex-row items-center">
              <Chip
                selected
                label={pressed.what}
                accessibilityLabel={gt`Remove ${{ filter: pressed.what }}`}
                trailingIcon="xmark"
                wrap
                onPress={behind.clear}
              />
            </View>
            {head}
          </View>
        );
      }
      case "section": {
        const { list } = item;
        const state = lists.get(list.id);
        const total = list.total === null || said.has(list.total) ? null : list.total;
        const barText = searches ? typed : "";
        const sectionSearch =
          isShort || state === undefined
            ? null
            : engineSectionSearchChip(state.query.search, barText);
        const heading = (
          <GroupHeading
            title={[list.label, list.from].filter(Boolean).join(" · ")}
            detail={[list.count === 0 ? null : String(list.count), total]
              .filter(Boolean)
              .join(" · ")}
            onPress={() => setOpened(list.id)}
          />
        );
        if (sectionSearch === null || state === undefined) return heading;
        const sectionSearchLabel = m(AVALON_ENGINE_PAGE_COPY.searchChip(sectionSearch));
        return (
          <View className="gap-2">
            {heading}
            <View className="flex-row flex-wrap items-center gap-x-2">
              <View className="min-h-11 justify-center">
                <Chip
                  selected
                  label={sectionSearchLabel}
                  accessibilityLabel={gt`Remove ${{ filter: sectionSearchLabel }}`}
                  trailingIcon="xmark"
                  wrap={grows}
                  onPress={() => {
                    const { search: _search, ...rest } = state.query;
                    const trimmed = barText.trim();
                    state.setQuery(trimmed === "" ? rest : { ...rest, search: trimmed });
                  }}
                />
              </View>
            </View>
          </View>
        );
      }
      case "group":
        return <GroupHeading title={item.label} detail={item.detail} />;
      case "row":
        return (
          <GroupSlice first={item.first} last={item.last}>
            <EngineRow list={item.list} row={item.row} separated={!item.first} acts={rowActs} />
          </GroupSlice>
        );
      case "now":
        return (
          <TimeMark
            now
            label={gt`Now, ${{ time: avalonEngineTime(`${clock.isoDay}T${two(clock.hour)}:${two(clock.minute)}`, context) ?? "" }}`}
          />
        );
      case "free":
        return (
          <TimeMark
            label={gt`Free until ${{ time: avalonEngineTime(item.until, context) ?? "" }}`}
          />
        );
      case "board":
        return (
          <EngineBoard
            list={item.list}
            acts={rowActs}
            onShowList={() => lists.get(item.list.id)?.setView("rows")}
          />
        );
      case "empty": {
        const state = lists.get(item.list.id);
        if (state === undefined) return null;
        if (state.failed !== null)
          return headIds.has(item.list.id) ? null : (
            <Notice
              message={state.failed.problem}
              {...(state.failed.retry
                ? { action: { label: m(AVALON_RETRY), onPress: state.retry } }
                : {})}
            />
          );
        if (state.loading)
          return !state.matched || item.list.block.later === true ? (
            <AvalonSkeletonStatus label={gt`Loading`}>
              <AvalonWorkRowSkeletons />
            </AvalonSkeletonStatus>
          ) : null;
        const { query } = state;
        const narrowed = Boolean(query.search) || Boolean(query.filters?.length);
        return narrowed ? (
          <EmptyState
            variant="plain"
            title={
              query.search
                ? gt`Nothing matches “${{ text: query.search }}”`
                : gt`Nothing matches these filters`
            }
            detail={
              query.search
                ? gt`Clear the search to see everything again.`
                : gt`Clear them to see everything again.`
            }
            action={
              <Button
                tone="secondary"
                label={gt`Clear`}
                onPress={() => {
                  if (
                    singleList === undefined &&
                    (state.query.search ?? "") === pageSearch &&
                    pageSearch !== ""
                  )
                    search("");
                  state.clearNarrowing();
                }}
              />
            }
          />
        ) : item.alone ? (
          <EmptyState
            variant="plain"
            title={item.list.empty}
            detail={add?.kind === item.list.block.kind ? gt`They show here as you add them.` : ""}
            action={
              add?.kind === item.list.block.kind ? (
                <Button
                  tone="primary"
                  icon="plus"
                  label={add.label}
                  onPress={() => act(add, null)}
                />
              ) : undefined
            }
          />
        ) : (
          <ListSection>
            <ListRowLayout label={item.list.empty} disabled />
            {item.add === null || fixed ? null : (
              <ListActionRow
                icon="plus"
                tone="accent"
                label={item.add.label}
                onPress={() => act(item.add!, null)}
              />
            )}
          </ListSection>
        );
      }
      case "add":
        return fixed ? null : (
          <GroupSlice first={item.first} last={item.last}>
            <ListActionRow
              icon="plus"
              tone="accent"
              label={item.doable.label}
              onPress={() => act(item.doable, null)}
            />
          </GroupSlice>
        );
      case "found":
        return (
          <GroupSlice first={item.first} last={item.last}>
            <EngineFoundRow
              hit={item.hit}
              kind={item.list.block.kind}
              context={context}
              separated={!item.first}
              onOpen={() => onOpen({ id: item.hit.id, kind: item.hit.kind })}
            />
          </GroupSlice>
        );
      case "foot": {
        const state = lists.get(item.list.id);
        if (state === undefined || (state.more === null && !item.cut)) return null;
        return (
          <View className="gap-3">
            {state.failed === null ? null : (
              <Notice
                message={state.failed.problem}
                {...(state.failed.retry
                  ? { action: { label: m(AVALON_RETRY), onPress: state.retry } }
                  : {})}
              />
            )}
            {item.cut ? (
              <ListSection>
                <ListActionRow
                  tone="accent"
                  label={m(AVALON_SPACE_COPY.showAll)}
                  accessibilityLabel={gt`Show all ${{ list: item.list.label }}`}
                  onPress={() => setOpened(item.list.id)}
                />
              </ListSection>
            ) : state.failed !== null ? null : item === trailingFoot ? (
              // The end of the list asks for more by itself.
              <View className="items-center py-3">
                <AppActivityIndicator accessibilityLabel={gt`Loading`} />
              </View>
            ) : (
              <ListSection>
                <ListActionRow
                  tone="accent"
                  label={m(AVALON_SPACE_COPY.showMore)}
                  accessibilityLabel={gt`Show more ${{ list: item.list.label }}`}
                  loading={state.loading}
                  onPress={state.more ?? state.retry}
                />
              </ListSection>
            )}
          </View>
        );
      }
    }
  };
  const last = items.at(-1);
  /** It says where the records are from on top of it, in place of who changed them last. */
  const hasPanel = items.some(
    (item) => item.kind === "block" && look.blocks[item.at]?._tag === "panel",
  );
  const said = new Set(
    look.blocks.flatMap((block) =>
      block._tag === "panel" ? [block.lead, ...block.rest].flatMap((one) => one?.text ?? []) : [],
    ),
  );
  const foot = last?.kind === "add" ? items.at(-2) : last;
  // On a board or a calendar what comes may be in a lane or a day out of sight, so the end stays near
  // and would ask for every page there is: a tap does.
  const trailingFoot =
    foot?.kind === "foot" && foot.list.view !== "board" && foot.list.view !== "calendar"
      ? foot
      : undefined;
  const { answer } = acts;
  const asked = asking === null ? undefined : lists.get(asking[0]);
  const finds = asking?.[1].kind === "filter" ? engineFindsKind(asking[1].column) : null;
  const pull =
    props.pull === undefined
      ? undefined
      : {
          ...props.pull,
          onRefresh: () => {
            for (const state of lists.values()) state.refresh();
            props.pull?.onRefresh();
          },
        };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={
          about === null
            ? (props.bar?.title ?? look.title)
            : opened !== null
              ? look.title
              : (page.space.kinds.find((one) => one.kind === about.row.kind)?.one ?? look.title)
        }
        actions={actions}
        menus={menus}
        // One list opened alone leads back to all of the page, by the iPhone's own Back too.
        guardBack={opened !== null}
        {...(opened !== null
          ? { onBack: closeOpened }
          : props.onBack === undefined
            ? {}
            : { onBack: props.onBack })}
        {...(searches ? { search: bar } : {})}
      />
      <ScreenContent surface="screen">
        <AvalonKeyboardRoom>
          <AvalonLoaded waited={props.waited === true}>
            <AvalonRowList<EngineItem>
              ref={listRef}
              key={opened ?? "page"}
              {...(pull ?? {})}
              contentInsetAdjustmentBehavior="automatic"
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                paddingTop: 12,
                paddingBottom: tab === null ? 24 + bottomInset : avalonTabFoot(tab.bottomClearance),
              }}
              data={unused === null ? items : NOTHING_YET}
              keyExtractor={(item) => item.id}
              getItemType={(item) => item.kind}
              extraData={{
                page,
                busy: acts.busy,
                tabs: tabs.picked,
                locale,
                choosing,
                rows: kept.rows,
                stays,
              }}
              estimatedItemSize={64}
              onEndReached={() => {
                if (trailingFoot === undefined || trailingFoot.cut) return;
                const state = lists.get(trailingFoot.list.id);
                if (state !== undefined && !state.loading && state.failed === null) state.more?.();
              }}
              onEndReachedThreshold={0.5}
              onScrollBeginDrag={hold}
              ListEmptyComponent={
                unused === null ? null : (
                  <View className="items-center gap-2 px-12 py-8">
                    <Text textRole="title" className="text-center font-t3-bold text-foreground">
                      {unused.title}
                    </Text>
                    {unused.detail === null ? null : (
                      <Text textRole="body" className="text-center text-foreground-muted">
                        {unused.detail}
                      </Text>
                    )}
                    {unused.add === null || fixed ? null : (
                      <View className="mt-3">
                        <Button
                          tone="primary"
                          icon="plus"
                          label={unused.add.label}
                          onPress={() => act(unused.add!, null)}
                        />
                      </View>
                    )}
                  </View>
                )
              }
              ListHeaderComponent={
                <View
                  className={cn(
                    "gap-3 px-4",
                    !stacked && (props.notice ?? draft ?? null) !== null ? "pb-3" : "pb-1",
                  )}
                >
                  {/* A list opened by itself leads back from the bar. */}
                  {hasTabs && opened === null && props.bar !== null ? (
                    <AvalonTabChips label={props.bar.label} tabs={props.bar.tabs} />
                  ) : null}
                  {draft}
                  {opened === null || props.stale === true ? props.notice : null}
                  {hasPanel && page.about === undefined ? null : props.source}
                  {page.about?.unasked === undefined ? null : (
                    <Notice message={page.about.unasked} />
                  )}
                  {page.space.paused ? (
                    <Notice
                      icon="pause"
                      message={gt`This Space is paused. You can look, but nothing in it can change until an owner starts it again.`}
                    />
                  ) : null}
                </View>
              }
              renderItem={({ item, index }) => (
                <View
                  className={
                    index === 0 && item.kind === "head"
                      ? stacked && opened === null
                        ? "px-4 pb-2 pt-3"
                        : "px-4 pb-2"
                      : item.kind === "add" && item.first
                        ? "px-4 pt-4"
                        : SPACING[item.kind]
                  }
                  // Rows stay where they are from the moment a finger reaches for one.
                  {...(item.kind === "row" || item.kind === "board" ? { onTouchStart: hold } : {})}
                >
                  <AvalonRow
                    id={item.kind === "row" ? item.row.id : item.id}
                    leaving={
                      stays?.has(item.id) === false ||
                      (item.kind === "row" && kept.of(item.row.id) !== undefined)
                    }
                  >
                    {draw(item)}
                  </AvalonRow>
                </View>
              )}
              ListFooterComponent={
                about === null || !live || opened !== null ? null : (
                  <View className="px-4 pt-6">
                    <EngineStream
                      noticeSpace={props.noticeSpace}
                      target={props.target}
                      space={page.space}
                      now={now}
                      zone={zone}
                      stream={stream}
                      box={
                        stream.notes.draftKey === null ? null : (
                          <EngineNoteBox
                            key={stream.notes.draftKey}
                            target={props.target}
                            noteKey={stream.notes.draftKey}
                            space={page.space}
                            notes={stream.notes}
                          />
                        )
                      }
                      onOpen={onOpen}
                      onGone={() => props.onBack?.()}
                    />
                  </View>
                )
              }
            />
          </AvalonLoaded>
        </AvalonKeyboardRoom>
        {problem === null ? null : (
          <View
            pointerEvents="box-none"
            className="absolute inset-x-0 bottom-0 px-4"
            style={{ paddingBottom: overlayBottom }}
          >
            <Notice
              floating
              tone="danger"
              message={problem}
              onDismiss={() => {
                setUnsent(null);
                acts.clear();
              }}
            />
          </View>
        )}
        {choosing !== null && choosingIn !== undefined ? (
          <EngineManyBar
            chosen={chosen}
            total={choosingIn.block.count}
            bottom={overlayBottom}
            disabled={!choosingIn.matched}
            onChoose={(what) => choose(choosing.list, what)}
            onChange={() => {
              if (choosingIn.matched) setChanging(true);
            }}
            onClose={() => setChoosing(null)}
          />
        ) : problem === null ? (
          props.over
        ) : null}
      </ScreenContent>
      {answer === null ? null : (
        <EngineAnswerSheet
          answer={answer}
          busy={acts.busy !== null}
          onClose={acts.clear}
          onOpen={(row) => {
            acts.clear();
            onOpen(row);
          }}
          onKeepBoth={() => void acts.keepBoth()}
        />
      )}
      {about === null || !stream.talking ? null : (
        <EngineTalkSheet
          onClose={stream.closeTalk}
          target={props.target}
          record={about.row}
          space={page.space}
          agents={stream.agents}
          talking={stream.notes.talking}
          problem={stream.notes.problem}
          onTalk={stream.notes.talk}
        />
      )}
      {!pinning || about === null ? null : (
        <EnginePinSheet
          target={props.target}
          record={about.row.id}
          title={about.row.title}
          onClose={() => setPinning(false)}
        />
      )}
      {!changing || choosingIn === undefined || !choosingIn.matched ? null : (
        <EngineManySheet
          noticeSpace={props.noticeSpace}
          now={now}
          target={props.target}
          space={page.space.space}
          pick={avalonManyPick(page.space.space, listOf(choosingIn), chosen)}
          onChanged={() => {
            for (const state of lists.values()) state.showNew();
          }}
          onSaved={() => {
            setChanging(false);
            setChoosing(null);
          }}
          onClose={() => setChanging(false)}
        />
      )}
      {asking === null || asked === undefined ? null : asking[1].kind === "view" ? (
        <EngineViewSheet state={asked} view={asking[1].view} onClose={() => setAsking(null)} />
      ) : finds !== null ? (
        <EngineLinkFilterSheet
          state={asked}
          target={props.target}
          space={page.space.space}
          column={asking[1].column}
          kind={finds}
          names={linked(asked)}
          onPicked={({ id, name }) => setPicked((all) => new Map(all).set(id, name))}
          onClose={() => setAsking(null)}
        />
      ) : (
        <EngineFilterSheet
          state={asked}
          column={asking[1].column}
          currency={props.currency}
          now={new Date(now)}
          zone={zone}
          onClose={() => setAsking(null)}
        />
      )}
      {holding === null ? null : (
        <EngineMovesSheet
          list={holding[0]}
          row={holding[1]}
          stages={avalonStagesOf(page.space, holding[1].row.kind, holding[0].block)}
          onClose={() => setHolding(null)}
          onPick={(move) => pick(holding[1], move)}
        />
      )}
    </View>
  );
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const NOTHING_YET: ReadonlyArray<EngineItem> = [];

/** A board runs edge to edge; a row touches the one above it; everything else keeps the page's margin. */
const SPACING: Record<EngineItem["kind"], string> = {
  headline: "px-4 pt-2",
  block: "px-4 pt-3",
  head: "px-4 pb-2 pt-6",
  section: "px-4 pt-5",
  group: "px-4 pb-2 pt-3",
  row: "px-4",
  now: "px-4",
  free: "px-4",
  board: "pt-1",
  empty: "px-4",
  add: "px-4",
  found: "px-4",
  foot: "px-4 pt-3",
};
