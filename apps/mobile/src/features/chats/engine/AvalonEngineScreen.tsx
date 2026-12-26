import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonExportList } from "@t3tools/client-runtime/avalon/engine/transfer";
import {
  type AvalonEngineDoable,
  type AvalonEnginePageView,
  type AvalonEnginePrintOption,
  type AvalonEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { AvalonTabChips } from "../components/AvalonTabChips";
import { AvalonWorkFrame, AvalonWorkStaleNotice } from "../components/AvalonWorkPieces";
import { useAvalonWaited } from "../components/avalonRowMotion";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { targetOf } from "../components/AvalonFormShell";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import {
  AVALON_ENGINE_CHANGE_COPY as COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { EngineChange } from "./EngineChange";
import {
  avalonEngineDoneAtom,
  dismissAvalonEngineDone,
  engineNoticeSpace,
  sayAvalonEngineDone,
} from "./engineDone";
import { EngineDoneToast } from "./EngineDoneToast";
import { EngineExportSheet, useEngineMayExport } from "./EngineExport";
import { EnginePrintSheet } from "./EnginePrint";
import { engineAsksOf, engineFolded } from "./enginePage";
import { engineStageOf } from "./engineUndo";
import { EngineAskToOpen, EngineGoneScreen } from "./govern/EngineArchived";
import { EngineAskPeople } from "./govern/EngineAskPeople";
import {
  useAvalonEngineNewer,
  useAvalonEngineRestore,
  useOpenEngineChange,
  useAvalonEngineOwner,
  useEngineChangeWaits,
  useEngineManageMenuItems,
  useEngineWhatIPaid,
} from "./govern/useAvalonEngineGovern";
import { AvalonEngineDraftPage } from "./AvalonEngineDraftPage";
import { useEngineMayImport } from "./importCalls";
import { AvalonEnginePage } from "./AvalonEnginePage";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { useEngineSearch, type EngineSearchWords } from "./useEngineSearch";
import { EngineWaiting } from "./EngineWaiting";
import { useEnginePlace, type EngineAt } from "./useEnginePlace";
import { enginePageActions } from "./enginePageActions";
import { useEngineOpenFile } from "./useEngineOpenFile";
import {
  useAvalonEnginePage,
  useAvalonEngineSend,
  useAvalonEngineSpaceOf,
} from "./useAvalonEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly screen?: string | undefined;
  /** The record this page is about. */
  readonly record?: string;
  /** The Space Back returns to, null for Waiting, omitted for direct links. */
  readonly from?: string | null;
  /** A draft nobody has published: its page over made-up records. */
  readonly draft?: string;
  /** The role a draft's made-up record is seen as. */
  readonly role?: string;
  /** What just went live from here with nobody but owners in it: this page asks who should have it. */
  readonly asks?: ReadonlyArray<string> | undefined;
  /** The change that waits for this Space is open on it: when Settings just saved it, or 0. */
  readonly change?: number | "offer" | undefined;
};
type PageProps = { readonly target: AvalonWorkTarget; readonly params: Params };

/** A Space the engine draws, one record's page in it, or a draft of one. */
export function AvalonEngineScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const { params } = route;
  const target = targetOf(params);
  if (target === null)
    return (
      <AvalonWorkFrame title={m(AVALON_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(AVALON_SPACE_COPY.gone)}
          detail={m(AVALON_SPACE_COPY.goneDetail)}
        />
      </AvalonWorkFrame>
    );
  // Another of the Space's screens is the same page to Back, but starts afresh.
  const key = JSON.stringify({ ...params, change: undefined });
  return params.draft === undefined ? (
    <AvalonLivePage key={key} target={target} params={params} />
  ) : (
    <DraftPage key={key} target={target} params={params} draft={params.draft} />
  );
}

function DraftPage({ target, params, draft }: PageProps & { readonly draft: string }) {
  // A change to a live Space is read on the Space itself, among its own records.
  if (useEngineChangeWaits(target, draft))
    return <AvalonLivePage target={target} params={{ ...params, space: draft, change: 0 }} />;
  return (
    <AvalonEngineDraftPage
      target={target}
      draftId={draft}
      screen={params.screen}
      record={params.record}
      role={params.role}
    />
  );
}

/** A change asks for what the record's own page says may change, or for the one field tapped. */
function formOf(page: AvalonEnginePageView, doable: AvalonEngineDoable, only: string | undefined) {
  if (doable.id !== "edit") return doable;
  const record = page.blocks.find((block) => block._tag === "record");
  const asks =
    doable.asks.length > 0 || record === undefined
      ? doable.asks
      : engineAsksOf(record.columns, record.row);
  return {
    ...doable,
    asks: only === undefined ? engineFolded(asks) : asks.filter((one) => one.name === only),
  };
}

function PinnedWaiting({
  title,
  target,
  space,
  owner,
  state,
  refresh,
  tabs,
  words,
}: {
  readonly title: string;
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly owner: boolean;
  readonly state: Exclude<ReturnType<typeof useAvalonEnginePage>, { readonly _tag: "ready" }>;
  readonly refresh: () => void;
  readonly tabs: React.ReactNode;
  readonly words: EngineSearchWords;
}) {
  const search = useEngineSearch(title, words.value, words.onChange);
  const gt = useGT();
  const m = useMessages();
  return (
    <AvalonWorkFrame title={title} {...(state._tag === "loading" ? { search } : {})}>
      {tabs}
      {state._tag === "loading" ? (
        <AvalonSkeletonStatus label={gt`Loading`}>
          <AvalonWorkRowSkeletons />
        </AvalonSkeletonStatus>
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed
          title={m(AVALON_SPACE_COPY.loadFailed)}
          cause={state.cause}
          onRetry={refresh}
        />
      ) : (
        <EngineAskToOpen target={target} space={space} owner={owner} />
      )}
    </AvalonWorkFrame>
  );
}

type Change = Pick<Params, "space" | "change" | "asks">;

/** Dock tabs keep navigation state locally; pushed pages keep it in the route. */
export function AvalonLivePage({
  target,
  params,
  tab,
}: PageProps & {
  readonly tab?: {
    readonly space: string;
    readonly title: string;
    readonly onTab: (at: EngineAt) => void;
  };
}) {
  const navigation = useNavigation();
  const { record } = params;
  const { at, name, bar } = useEnginePlace(
    target,
    params,
    tab?.onTab ??
      ((next) => navigation.setParams({ space: next.space, screen: next.screen } as never)),
    tab?.space,
  );
  const { space, screen } = at;
  const [local, setLocal] = useState<Change | null>(null);
  const { asks, change } = tab === undefined ? params : local?.space === space ? local : {};
  const onSpace = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a slow publish answers after its reader may have left, and must not bring them back
  useLayoutEffect(() => {
    onSpace.current = space;
    return () => {
      onSpace.current = null;
    };
  }, [space]);
  const setChange = (next: Change) => {
    if (tab !== undefined) setLocal(next);
    else if (onSpace.current === next.space)
      navigation.setParams({
        draft: undefined,
        change: undefined,
        asks: undefined,
        ...next,
      } as never);
  };
  const state = useAvalonEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
    ...(record === undefined ? {} : { record }),
    // Under a row of tabs every list shows its first rows at once.
    ...(record !== undefined || bar === null || bar.tabs.length === 0 ? {} : { oneTab: false }),
  });
  const { refresh } = state;
  // Typed before the page was here; it is the page's to search for once it is. Kept by what was
  // asked for: `at` can settle on another Space while its page loads.
  const searchAt = `${params.space}:${params.screen ?? ""}`;
  const [early, setEarly] = useState({ at: searchAt, text: "" });
  const words: EngineSearchWords = {
    value: early.at === searchAt ? early.text : "",
    onChange: (text) => setEarly({ at: searchAt, text }),
  };
  const spaceOf = useAvalonEngineSpaceOf(target, space);
  const owner = useAvalonEngineOwner(target.environmentId);
  const m = useMessages();
  const focused = useIsFocused();
  const restore = useAvalonEngineRestore(target);
  const openChange = useOpenEngineChange(target, true);
  const { zone } = useAvalonWorkZone(target);
  const noticeSpace = engineNoticeSpace(
    state._tag === "ready" ? state.value.space.space : space,
    params.from,
  );
  const { send, sendStep } = useAvalonEngineSend(target, noticeSpace);
  const done = useAtomValue(avalonEngineDoneAtom);
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
  const waited = useAvalonWaited(`${space}/${record ?? ""}`, state._tag === "ready");
  const pull = useAvalonListPull(false, refresh);
  const [printing, setPrinting] = useState<AvalonEnginePrintOption | null>(null);
  const [exporting, setExporting] = useState<{ readonly list: AvalonExportList | null } | null>(
    null,
  );
  const mayExport = useEngineMayExport(target.environmentId);
  const mayImport = useEngineMayImport(target.environmentId);
  const card = state._tag === "ready" && record === undefined ? state.value.space : null;
  const update = useAvalonEngineNewer(
    target,
    {
      space,
      page:
        owner &&
        focused &&
        record === undefined &&
        !asks?.length &&
        state._tag === "ready" &&
        !state.stale &&
        link === "connected"
          ? state.value
          : null,
    },
    change === undefined
      ? (one) => {
          const at = sayAvalonEngineDone(
            { ...target, space: noticeSpace ?? space },
            m(COPY.automatic(one.name)),
            async () => {
              const back = await restore(one.space, one.previous, one.version);
              if (!back.ok) return back.problem;
              if (back.value._tag === "asks") return null;
              const says = avalonWentBackSays(m, back.value.says);
              return `${m(COPY.asItWas(one.name))}\n${says}`.trim();
            },
          );
          return () => dismissAvalonEngineDone(at);
        }
      : undefined,
  );
  const manage = useEngineManageMenuItems(target, card, update.reviews, (one) =>
    one.space === space ? setChange({ space, change: one.made }) : openChange(one.space, one.made),
  );
  const paid = useEngineWhatIPaid(target, card);
  const openFile = useEngineOpenFile(target);
  if (state._tag !== "ready") {
    const tabs =
      bar === null || record !== undefined || bar.tabs.length === 0 ? null : (
        <AvalonTabChips label={bar.label} tabs={bar.tabs} />
      );
    if (tab !== undefined)
      return (
        <PinnedWaiting
          title={name ?? tab.title}
          target={target}
          space={space}
          owner={owner}
          state={state}
          refresh={refresh}
          tabs={tabs}
          words={words}
        />
      );
    if ((state._tag === "gone" || state._tag === "refused") && record === undefined)
      return <EngineGoneScreen target={target} space={space} state={state} onRestored={refresh} />;
    return (
      <EngineWaiting
        state={state}
        title={name ?? ""}
        words={record === undefined ? words : undefined}
        record={record !== undefined}
        onRetry={refresh}
        tabs={tabs}
      />
    );
  }
  const page = state.value;
  const open = (row: Pick<AvalonEngineRow, "id" | "kind">) =>
    navigation.dispatch(
      StackActions.push("AvalonEngineRecord", {
        ...target,
        space: spaceOf(row.kind),
        from: noticeSpace ?? null,
        record: row.id,
      }),
    );
  const actions = enginePageActions({
    page,
    target,
    record,
    from: params.from,
    done,
    send,
    sendStep,
    open,
    mayExport,
    mayImport,
    onBack: tab === undefined ? () => navigation.goBack() : undefined,
    onExport: (list) => setExporting({ list }),
    onImport: (kind) => navigation.navigate("AvalonEngineImport", { ...target, space, kind }),
    onColumn: (column) => navigation.navigate("AvalonEngineColumn", column),
  });
  return (
    <>
      <AvalonEnginePage
        key={`${page.space.space}:${page.screen.id}`}
        page={page}
        zone={zone}
        target={target}
        place={{ record }}
        noticeSpace={noticeSpace}
        {...actions}
        manage={manage}
        paid={paid}
        bar={bar}
        onPrint={setPrinting}
        over={<EngineDoneToast target={target} space={noticeSpace} />}
        waited={waited}
        early={words}
        pull={pull}
        stale={state.stale || link === "offline"}
        notice={
          state.stale || link === "offline" ? (
            <AvalonWorkStaleNotice
              environmentId={target.environmentId}
              readAt={page.readAt}
              onRetry={refresh}
            />
          ) : asks?.length ? (
            <EngineAskPeople
              target={target}
              spaces={asks}
              online={link === "connected"}
              onDone={() => setChange({ space })}
            />
          ) : undefined
        }
        onOpenFile={openFile}
        onForm={(doable, row, only) => {
          const about = page.about?.row;
          // A list's row carries only the columns it shows, so a change starts from the whole record.
          if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
          const currency = avalonRowCurrency(row ?? about);
          const stage = row === null ? undefined : engineStageOf(row, page.about);
          const became = page.space.kinds
            .find((one) => one.kind === doable.kind)
            ?.stages.find((stage) => stage.id === doable.to)?.label;
          navigation.navigate("AvalonEngineForm", {
            ...target,
            space: page.space.space,
            from: noticeSpace,
            doable: formOf(page, doable, only),
            row,
            today: page.today,
            ...(about === undefined ? {} : { about }),
            ...(stage === undefined ? {} : { stage }),
            ...(became === undefined ? {} : { became }),
            ...(currency === undefined ? {} : { currency }),
          });
        }}
      />
      {owner && focused && change !== undefined && record === undefined ? (
        <EngineChange
          target={target}
          space={page.space}
          online={!state.stale && link === "connected"}
          key={space}
          open={change}
          onClose={() => setChange({ space })}
          onLive={(people) => setChange({ space, asks: people })}
        />
      ) : null}
      {printing === null || page.about === undefined ? null : (
        <EnginePrintSheet
          target={target}
          space={page.space.space}
          recordId={page.about.row.id}
          option={printing}
          onClose={() => setPrinting(null)}
        />
      )}
      {exporting === null ? null : (
        <EngineExportSheet
          target={target}
          space={page.space}
          list={exporting.list}
          onClose={() => setExporting(null)}
        />
      )}
    </>
  );
}
