import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinRowCurrency } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinEngineDoable, KinEnginePageView, KinEngineRow } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";

import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinWorkFrame, KinWorkStaleNotice } from "../components/KinWorkPieces";
import { useKinListPull } from "../components/useKinListPull";
import { targetOf } from "../KinWorkFormScreens";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineDraft } from "./EngineDraft";
import { engineAsksOf } from "./enginePage";
import { KinEnginePage } from "./KinEnginePage";
import {
  useKinEngineAct,
  useKinEngineDraft,
  useKinEnginePage,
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
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { state } = props;
  return (
    <KinWorkFrame title={props.title} onBack={() => navigation.goBack()}>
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
  return { ...doable, asks: only === undefined ? asks : asks.filter((one) => one.name === only) };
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
  const { act } = useKinEngineAct(target);
  const pull = useKinListPull(false, refresh);
  if (state._tag !== "ready")
    return (
      <Waiting
        state={state}
        title={
          spaces._tag === "ready"
            ? (spaces.value.spaces.find((card) => card.space === space)?.name ?? "")
            : ""
        }
        onRetry={refresh}
      />
    );
  const page = state.value;
  const open = (row: Pick<KinEngineRow, "id" | "kind">) =>
    navigation.dispatch(
      StackActions.push("KinEngine", { ...target, space: spaceOf(row.kind), record: row.id }),
    );
  return (
    <KinEnginePage
      page={page}
      zone={zone}
      place={{ target, record }}
      send={act}
      pull={pull}
      notice={
        state.stale ? (
          <KinWorkStaleNotice environmentId={target.environmentId} onRetry={refresh} />
        ) : undefined
      }
      onBack={() => navigation.goBack()}
      onOpen={open}
      onForm={(doable, row, only) => {
        const about = page.about?.row;
        // A list's row carries only the columns it shows, so a change starts from the whole record.
        if (doable.id === "edit" && row !== null && row.id !== about?.id) return open(row);
        const currency = kinRowCurrency(row ?? about);
        navigation.navigate("KinEngineForm", {
          ...target,
          space: page.space.space,
          doable: formOf(page, doable, only),
          row,
          ...(currency === undefined ? {} : { currency }),
        });
      }}
    />
  );
}

const nothing = () => {};

function DraftPage({ target, params, draftId }: PageProps & { readonly draftId: string }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { screen, record } = params;
  const held = useKinEngineDraft(target, {
    draftId,
    ...(screen === undefined ? {} : { screen }),
    ...(record === undefined ? {} : { record }),
  });
  const { zone } = useKinWorkZone(target);
  const pull = useKinListPull(false, held.refresh);
  const { draft, page } = held;
  if (draft._tag !== "ready")
    return <Waiting state={draft} title={gt`Draft`} onRetry={held.refresh} />;
  const card: ReactNode = (
    <EngineDraft
      draft={draft.value}
      check={held.check}
      checking={held.checking}
      publishing={held.publishing}
      problem={
        held.problem ??
        (held.checkFailure === null
          ? null
          : kinFailureText(
              held.checkFailure,
              gt`The check stopped before it finished.`,
              undefined,
              m,
            ))
      }
      onCheck={held.startCheck}
      onPublish={(checkId, answer) =>
        void held.publish(checkId, answer).then((live) => {
          if (live === null) return;
          navigation.dispatch(StackActions.replace("KinEngine", { ...target, space: live.space }));
        })
      }
    />
  );
  if (page._tag !== "ready")
    // A draft with mistakes in it may have no page yet; what needs fixing still shows.
    return page._tag === "loading" ? (
      <Waiting state={page} title={gt`Draft`} onRetry={held.refresh} />
    ) : (
      <KinWorkFrame title={gt`Draft`} onBack={() => navigation.goBack()}>
        {card}
        <Notice message={gt`There's no page to show until this is fixed.`} />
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
      pull={pull}
      draft={
        record === undefined ? (
          card
        ) : (
          <Notice
            icon="pencil"
            message={gt`This is a draft. Everything in it is made up, and nothing here is saved.`}
          />
        )
      }
      onBack={() => navigation.goBack()}
      onOpen={(row) =>
        navigation.dispatch(StackActions.push("KinEngine", { ...params, record: row.id }))
      }
      onForm={nothing}
    />
  );
}
