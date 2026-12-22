import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ChatAttachmentId,
  type KinEngineDoable,
  type KinEnginePageView,
  type KinEnginePrintOption,
  type KinEngineRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { downloadAndShareAttachment } from "../../../lib/attachmentDownload";
import { assetEnvironment } from "../../../state/assets";
import { usePreparedConnection } from "../../../state/session";
import { useAtomQueryRunner } from "../../../state/use-atom-query-runner";
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinTabChips } from "../components/KinTabChips";
import { KinTasksUndoToast } from "../components/KinTasksUndoToast";
import { KinWorkFrame, KinWorkStaleNotice } from "../components/KinWorkPieces";
import { useKinBottomInset } from "../components/KinScrollView";
import { useKinListPull } from "../components/useKinListPull";
import { targetOf } from "../KinWorkFormScreens";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineDraft } from "./EngineDraft";
import { EnginePrintSheet } from "./EnginePrint";
import { engineAsksOf, engineFolded } from "./enginePage";
import { engineStageOf } from "./engineUndo";
import { EngineGoneScreen } from "./govern/EngineArchived";
import { useEngineManageMenuItems } from "./govern/useKinEngineGovern";
import { KinEnginePage } from "./KinEnginePage";
import { useEngineSearch } from "./useEngineSearch";
import {
  dismissKinEngineDone,
  kinEngineDoneAtom,
  useKinEngineDraft,
  useKinEnginePage,
  useKinEngineSend,
  useKinEngineSpaceOf,
  useKinEngineSpaces,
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
          title={m(state._tag === "gone" ? KIN_SPACE_COPY.gone : KIN_SPACE_COPY.noAccessTitle)}
          detail={
            state._tag === "gone" ? m(KIN_SPACE_COPY.goneDetail) : gt`An owner can open it to you.`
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
  const { space, screen, record } = params;
  const { refresh, ...state } = useKinEnginePage(target, {
    space,
    ...(screen === undefined ? {} : { screen }),
    ...(record === undefined ? {} : { record }),
  });
  const spaces = useKinEngineSpaces(target);
  const spaceOf = useKinEngineSpaceOf(target, space);
  const { zone } = useKinWorkZone(target);
  const { send, undo } = useKinEngineSend(target, space);
  const link = kinHostLink(useKinHostAt(target.environmentId));
  const pull = useKinListPull(false, refresh);
  const focused = useIsFocused();
  const bottom = useKinBottomInset() + useContentBottomInset() + 12;
  const done = useAtomValue(kinEngineDoneAtom);
  const [printing, setPrinting] = useState<KinEnginePrintOption | null>(null);
  const gt = useGT();
  const manage = useEngineManageMenuItems(
    target,
    state._tag === "ready" && record === undefined ? state.value.space : null,
  );
  const m = useMessages();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const prepared = usePreparedConnection(target.environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const openFile = (id: string, name: string) => {
    if (/^F-[1-9]\d{0,9}$/.test(id)) {
      navigation.dispatch(StackActions.push("KinFile", { ...target, file: id, name }));
      return;
    }
    if (httpBaseUrl === null) {
      Dialog.alert(gt`Could not open file`, m(KIN_CHECK_CONNECTION));
      return;
    }
    void (async () => {
      const mimeType = /\.pdf$/i.test(name) ? "application/pdf" : "application/octet-stream";
      const result = await createAssetUrl({
        environmentId: target.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: ChatAttachmentId.make(id),
            fileName: name,
            mimeType,
          },
        },
      });
      if (result._tag === "Failure") {
        const message =
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`The file is unavailable.`;
        Dialog.alert(gt`Could not open file`, message);
        return;
      }
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (url === null) {
        Dialog.alert(gt`Could not open file`, gt`The file could not be opened.`);
        return;
      }
      const shared = await settlePromise(() =>
        downloadAndShareAttachment({
          url,
          attachment: { name, mimeType },
          signal: new AbortController().signal,
        }),
      );
      if (shared._tag === "Failure") {
        const message =
          errorDisplayMessage(squashAtomCommandFailure(shared), m) ?? gt`The file is unavailable.`;
        Dialog.alert(gt`Could not open file`, message);
      }
    })();
  };
  const onScreen = (next: string) => navigation.setParams({ screen: next } as never);
  if (state._tag !== "ready") {
    if ((state._tag === "gone" || state._tag === "refused") && record === undefined)
      return <EngineGoneScreen target={target} space={space} state={state} onRestored={refresh} />;
    const card =
      spaces._tag === "ready" ? spaces.value.spaces.find((one) => one.space === space) : undefined;
    return (
      <Waiting
        state={state}
        title={card?.name ?? ""}
        searches={record === undefined}
        onRetry={refresh}
        tabs={
          card === undefined || record !== undefined || card.screens.length < 2 ? null : (
            <KinTabChips
              label={gt`Pages in ${{ space: card.name }}`}
              tabs={card.screens.map((one, index) => ({
                id: one.id,
                label: one.label,
                selected: screen === undefined ? index === 0 : one.id === screen,
                onPress: () => onScreen(one.id),
              }))}
            />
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
        place={{ target, record }}
        send={send}
        manage={manage}
        onScreen={onScreen}
        onPrint={setPrinting}
        over={
          done === null ||
          !focused ||
          done.environmentId !== target.environmentId ||
          done.orgId !== target.orgId ? null : (
            <KinTasksUndoToast
              key={done.at}
              text={done.text}
              bottom={bottom}
              onUndo={done.back === null ? null : () => void undo(done.back!)}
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
  const page = record === undefined ? held.home : held.opened;
  if (draft._tag !== "ready")
    return <Waiting state={draft} title={gt`Draft`} onRetry={held.refresh} />;
  const { value } = draft;
  const name = value.name ?? gt`Draft`;
  const about: ReactNode = (
    <EngineDraft
      draft={value}
      progress={held.progress}
      checking={held.checking}
      busy={held.busy}
      problem={held.problem}
      onCheck={held.check}
      onPublish={(card, answer) => void held.publish(card, answer)}
      onOpenLive={() =>
        navigation.dispatch(StackActions.replace("KinEngine", { ...target, space: value.space }))
      }
    />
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
      place={null}
      send={() =>
        Promise.resolve({ _tag: "unsent", say: gt`Nothing in a draft is saved.`, retry: false })
      }
      onScreen={(next) => navigation.setParams({ screen: next } as never)}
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
