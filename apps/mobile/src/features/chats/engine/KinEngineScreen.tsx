import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { useKinCheckOnArrival } from "@t3tools/client-runtime/kin/engine/adjustForm";
import { kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinExportList } from "@t3tools/client-runtime/kin/engine/transfer";
import type { KinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import {
  type KinEngineDoable,
  type KinEnginePageView,
  type KinEnginePrintOption,
  type KinEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinTabChips } from "../components/KinTabChips";
import { KinTasksUndoToast } from "../components/KinTasksUndoToast";
import { KinWorkFrame, KinWorkStaleNotice } from "../components/KinWorkPieces";
import { useKinBottomInset } from "../components/KinScrollView";
import { useKinListPull } from "../components/useKinListPull";
import { targetOf } from "../components/KinFormShell";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineDraft } from "./EngineDraft";
import { EngineExportSheet, useEngineMayExport } from "./EngineExport";
import { EnginePrintSheet } from "./EnginePrint";
import { engineAsksOf, engineFolded } from "./enginePage";
import { engineStageOf } from "./engineUndo";
import { EngineAskPeople } from "./govern/EngineAskPeople";
import { EngineGoneScreen } from "./govern/EngineArchived";
import { useEngineManageMenuItems } from "./govern/useKinEngineGovern";
import { KinEnginePage } from "./KinEnginePage";
import { useEnginePlace } from "./useEnginePlace";
import { useEngineOpenFile } from "./useEngineOpenFile";
import { useEngineSearch } from "./useEngineSearch";
import {
  dismissKinEngineDone,
  kinEngineDoneAtom,
  useKinEngineDraft,
  useKinEnginePage,
  useKinEngineSend,
  useKinEngineSpaceOf,
} from "./useKinEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly screen?: string;
  /** The record this page is about. */
  readonly record?: string;
  /** A draft nobody has published: its page over made-up records. */
  readonly draft?: string;
  /** The draft's revision that Settings just made. */
  readonly made?: number;
};
type PageProps = { readonly target: KinWorkTarget; readonly params: Params };

/** A Space the engine draws, one record's page in it, or a draft of one. */
export function KinEngineScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const { params } = route;
  const target = targetOf(params);
  if (target === null)
    return (
      <KinWorkFrame title={m(KIN_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(KIN_SPACE_COPY.gone)}
          detail={m(KIN_SPACE_COPY.goneDetail)}
        />
      </KinWorkFrame>
    );
  // Another of the Space's screens is the same page to Back, but starts afresh.
  const key = JSON.stringify(params);
  return params.draft === undefined ? (
    <LivePage key={key} target={target} params={params} />
  ) : (
    <DraftPage key={key} target={target} params={params} draftId={params.draft} />
  );
}

/** The page's own bar over whatever stands in for a page that isn't here. */
function Waiting(props: {
  readonly state: Exclude<KinWorkReadState<unknown>, { readonly _tag: "ready" }>;
  readonly title: string;
  readonly onRetry: () => void;
  readonly tabs?: ReactNode;
  /** It stands in for one record's page, not a Space's. */
  readonly record?: boolean;
  /** The page it stands in for can be searched. */
  readonly searches?: boolean;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { state } = props;
  const search = useEngineSearch(props.title);
  return (
    <KinWorkFrame
      title={props.title}
      onBack={() => navigation.goBack()}
      {...(props.searches && state._tag === "loading" ? { search } : {})}
    >
      {props.tabs}
      {state._tag === "loading" ? (
        <KinSkeletonStatus label={gt`Loading`}>
          <KinWorkRowSkeletons />
        </KinSkeletonStatus>
      ) : state._tag === "failed" ? (
        <KinLoadFailed
          title={m(KIN_SPACE_COPY.loadFailed)}
          cause={state.cause}
          onRetry={props.onRetry}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={
            props.record
              ? gt`This isn't here any more`
              : m(state._tag === "gone" ? KIN_SPACE_COPY.gone : KIN_SPACE_COPY.noAccessTitle)
          }
          detail={
            props.record
              ? gt`It was removed, or it's no longer shared with you.`
              : state._tag === "gone"
                ? m(KIN_SPACE_COPY.goneDetail)
                : gt`An owner can open it to you.`
          }
        />
      )}
    </KinWorkFrame>
  );
}

/** A change asks for what the record's own page says may change, or for the one field tapped. */
function formOf(page: KinEnginePageView, doable: KinEngineDoable, only: string | undefined) {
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

function LivePage({ target, params }: PageProps) {
  const navigation = useNavigation();
  const { record } = params;
  const { at, name, bar } = useEnginePlace(target, params, (next) =>
    navigation.setParams({ space: next.space, screen: next.screen } as never),
  );
  const { space, screen } = at;
  const { refresh, ...state } = useKinEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
    ...(record === undefined ? {} : { record }),
  });
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { zone } = useKinWorkZone(target);
  const { send } = useKinEngineSend(target, space);
  const link = kinHostLink(useKinHostAt(target.environmentId));
  const pull = useKinListPull(false, refresh);
  const focused = useIsFocused();
  const bottom = useKinBottomInset() + useContentBottomInset() + 12;
  const done = useAtomValue(kinEngineDoneAtom);
  const [printing, setPrinting] = useState<KinEnginePrintOption | null>(null);
  const [exporting, setExporting] = useState<{ readonly list: KinExportList | null } | null>(null);
  const mayExport = useEngineMayExport(target.environmentId);
  const manage = useEngineManageMenuItems(
    target,
    state._tag === "ready" && record === undefined ? state.value.space : null,
  );
  const openFile = useEngineOpenFile(target);
  if (state._tag !== "ready") {
    if ((state._tag === "gone" || state._tag === "refused") && record === undefined)
      return <EngineGoneScreen target={target} space={space} state={state} onRestored={refresh} />;
    return (
      <Waiting
        state={state}
        title={name ?? ""}
        searches={record === undefined}
        record={record !== undefined}
        onRetry={refresh}
        tabs={
          bar === null || record !== undefined || bar.tabs.length === 0 ? null : (
            <KinTabChips label={bar.label} tabs={bar.tabs} />
          )
        }
      />
    );
  }
  const page = state.value;
  const open = (row: Pick<KinEngineRow, "id" | "kind">) =>
    navigation.dispatch(
      StackActions.push("KinEngineRecord", {
        ...target,
        space: spaceOf(row.kind),
        record: row.id,
      }),
    );
  return (
    <>
      <KinEnginePage
        page={page}
        zone={zone}
        target={target}
        place={{ record }}
        send={send}
        manage={manage}
        bar={bar}
        onPrint={setPrinting}
        onExport={mayExport ? (list) => setExporting({ list }) : undefined}
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <KinTasksUndoToast
              key={done.at}
              text={done.text}
              bottom={bottom}
              onUndo={done.back}
              onDismiss={dismissKinEngineDone}
            />
          )
        }
        pull={pull}
        notice={
          state.stale || link === "offline" ? (
            <KinWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
          ) : undefined
        }
        onBack={() => navigation.goBack()}
        onOpen={open}
        onOpenFile={openFile}
        onHistory={
          record === undefined
            ? undefined
            : () => navigation.navigate("KinEngineHistory", { ...target, space, record })
        }
        onForm={(doable, row, only) => {
          const about = page.about?.row;
          // A list's row carries only the columns it shows, so a change starts from the whole record.
          if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
          const currency = kinRowCurrency(row ?? about);
          const stage = row === null ? undefined : engineStageOf(row, page.about);
          const became = page.space.kinds
            .find((one) => one.kind === doable.kind)
            ?.stages.find((stage) => stage.id === doable.to)?.label;
          navigation.navigate("KinEngineForm", {
            ...target,
            space: page.space.space,
            doable: formOf(page, doable, only),
            row,
            ...(about === undefined ? {} : { about }),
            ...(stage === undefined ? {} : { stage }),
            ...(became === undefined ? {} : { became }),
            ...(currency === undefined ? {} : { currency }),
          });
        }}
      />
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

const nothing = () => {};

function DraftPage({ target, params, draftId }: PageProps & { readonly draftId: string }) {
  const navigation = useNavigation();
  const gt = useGT();
  const { screen, record } = params;
  const held = useKinEngineDraft(target, { draftId, screen, record: record ?? null });
  const { zone } = useKinWorkZone(target);
  const again = () => {
    held.refresh();
    held.refreshPage();
  };
  const pull = useKinListPull(false, again);
  const { draft } = held;
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  /** What just went live with nobody but owners in it. */
  const [asks, setAsks] = useState<ReadonlyArray<string>>([]);
  useKinCheckOnArrival({
    made: params.made ?? null,
    draft: draft._tag === "ready" ? draft.value : null,
    online,
    refresh: held.refresh,
    check: held.check,
  });
  const page = record === undefined ? held.home : held.opened;
  if (draft._tag !== "ready")
    return <Waiting state={draft} title={gt`Draft`} onRetry={held.refresh} />;
  const { value } = draft;
  const name = value.name ?? gt`Draft`;
  const about: ReactNode = (
    <>
      <EngineDraft
        draft={value}
        progress={held.progress}
        checking={held.checking}
        busy={held.busy}
        problem={held.problem}
        onCheck={held.check}
        onPublish={(card, answer) =>
          void held.publish(card, answer).then((done) => setAsks(done?.asks ?? []))
        }
        onConnect={() => navigation.navigate("KinConnections", { ...target })}
        onOpenLive={() =>
          navigation.dispatch(StackActions.replace("KinEngine", { ...target, space: value.space }))
        }
      />
      {asks.length === 0 ? null : (
        <EngineAskPeople target={target} spaces={asks} online={online} onDone={() => setAsks([])} />
      )}
    </>
  );
  // A draft with mistakes in it has no page yet; what needs fixing still shows.
  if (page._tag !== "ready")
    return (
      <KinWorkFrame title={name} onBack={() => navigation.goBack()}>
        {about}
        {value.problems.length > 0 ? null : page._tag === "loading" ? (
          <KinSkeletonStatus label={gt`Loading`}>
            <KinWorkRowSkeletons />
          </KinSkeletonStatus>
        ) : (
          <Notice message={gt`There's no page to show until this is fixed.`} />
        )}
      </KinWorkFrame>
    );
  return (
    <KinEnginePage
      page={page.value}
      zone={zone}
      target={target}
      place={null}
      send={() =>
        Promise.resolve({ _tag: "unsent", say: gt`Nothing in a draft is saved.`, retry: false })
      }
      bar={{
        title: undefined,
        label: gt`Pages in ${{ space: page.value.space.name }}`,
        tabs:
          page.value.space.screens.length < 2
            ? []
            : page.value.space.screens.map((one) => ({
                id: one.id,
                label: one.label,
                selected: one.id === page.value.screen.id,
                onPress: () => navigation.setParams({ screen: one.id } as never),
              })),
      }}
      pull={pull}
      draft={
        record === undefined ? (
          about
        ) : (
          <Notice
            icon="pencil"
            message={gt`This is a draft. Nobody is using it yet, and its records are made up.`}
          />
        )
      }
      onBack={() => navigation.goBack()}
      onOpen={(row) =>
        navigation.dispatch(StackActions.push("KinEngineRecord", { ...params, record: row.id }))
      }
      onOpenFile={nothing}
      onForm={nothing}
    />
  );
}
