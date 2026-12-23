import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useKinCheckOnArrival } from "@t3tools/client-runtime/kin/engine/adjustForm";
import {
  KIN_DRAFT_DISCARD,
  KIN_DRAFT_OWNER,
  kinDraftChanged,
  useKinDraftGone,
  useKinDraftMoves,
} from "@t3tools/client-runtime/kin/engine/drafts";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { KinLoadFailed } from "../components/KinLoadFailed";
import { KinSkeletonStatus, KinWorkRowSkeletons } from "../components/KinSkeletons";
import { KinWorkFrame } from "../components/KinWorkPieces";
import { useKinListPull } from "../components/useKinListPull";
import { kinHaptics } from "../kinHaptics";
import { useKinHostAt } from "../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineDraft } from "./EngineDraft";
import { EngineTryAs } from "./EngineTryAs";
import { EngineWaiting } from "./EngineWaiting";
import { useKinEngineOwner } from "./govern/useKinEngineGovern";
import { KinEnginePage } from "./KinEnginePage";
import {
  useEngineAskChief,
  useKinEngineDraftStudio,
  useKinEngineDraftTryPage,
  useKinEngineDraftWatch,
  useKinEnginePublish,
} from "./useEngineBuild";
import { useKinEngineDraft } from "./useKinEngine";

const nothing = () => {};

/** A Space being built: where it stands, its check, going live, and its pages over made-up records. */
export function KinEngineDraftPage(props: {
  readonly target: KinWorkTarget;
  readonly draftId: string;
  readonly screen?: string | undefined;
  /** One of its made-up records, seen as `role`. */
  readonly record?: string | undefined;
  readonly role?: string | undefined;
  /** The revision Settings just made, which then checks itself. */
  readonly made?: number | undefined;
}) {
  const { target, draftId, record } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const owner = useKinEngineOwner(target.environmentId);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const { zone } = useKinWorkZone(target);
  const [screen, setScreen] = useState(props.screen);
  const [role, setRole] = useState(props.role ?? KIN_DRAFT_OWNER);
  /** Goes up when someone else saves the draft, whose made-up records then start again. */
  const [version, setVersion] = useState(0);
  const [changed, setChanged] = useState<string | null>(null);

  const held = useKinEngineDraft(target, draftId);
  const { draft } = held;
  const view = draft._tag === "ready" ? draft.value : null;
  const rev = view?.rev ?? null;
  const { refresh: refreshStudio, ...read } = useKinEngineDraftStudio(target, { draftId, rev });
  const studio = read._tag === "ready" ? read.value : null;
  const watch = useKinEngineDraftWatch(target, draftId, owner && draft._tag !== "refused");
  const pulse = watch._tag === "ready" ? watch.value : null;
  const gone = !held.discarding && (draft._tag === "gone" || watch._tag === "gone");
  useKinDraftGone(gone, held.refreshShown);
  const page = useKinEngineDraftTryPage(target, {
    draftId,
    rev,
    enabled: view !== null && view.problems.length === 0,
    ...(role === KIN_DRAFT_OWNER ? {} : { role }),
    ...(record === undefined ? { screen } : { record }),
    version,
  });
  const publish = useKinEnginePublish(target);
  const chief = useEngineAskChief(target);
  const again = () => {
    held.refresh();
    refreshStudio();
  };
  const pull = useKinListPull(false, () => {
    again();
    page.refresh();
  });
  useKinDraftMoves(pulse, (now, saved) => {
    if (saved) {
      setVersion((count) => count + 1);
      setChanged(kinDraftChanged(m, now));
    }
    again();
  });
  const check = () => {
    publish.clear();
    held.check();
  };
  useKinCheckOnArrival({
    made: props.made ?? null,
    draft: view,
    online,
    refresh: held.refresh,
    check,
  });

  const back = () => navigation.goBack();
  const openLive = (space: string, asks?: ReadonlyArray<string>) =>
    navigation.dispatch(StackActions.replace("KinEngine", { ...target, space, asks }));
  if (draft._tag === "refused")
    return (
      <KinWorkFrame title={gt`Draft`} onBack={back}>
        <EmptyState
          variant="plain"
          title={m(KIN_ENGINE_PAGE_COPY.onlyOwnersBuild)}
          detail={gt`Ask an owner to look at this draft and publish it.`}
        />
      </KinWorkFrame>
    );
  if (gone)
    return (
      <KinWorkFrame title={gt`Draft`} onBack={back}>
        <Notice icon="trash" message={m(KIN_DRAFT_DISCARD.gone)} />
      </KinWorkFrame>
    );
  if (draft._tag !== "ready")
    return <EngineWaiting state={draft} title={gt`Draft`} onRetry={held.refresh} />;
  const { value } = draft;
  const name = value.name ?? gt`Draft`;
  const about =
    record !== undefined ? (
      <Notice
        icon="pencil"
        message={gt`This is a draft. Nobody is using it yet, and its records are made up.`}
      />
    ) : (
      <View className="gap-5">
        <EngineDraft
          draft={value}
          studio={studio}
          viewers={pulse?.viewers ?? studio?.viewers ?? []}
          changed={changed}
          onChangedRead={() => setChanged(null)}
          progress={held.progress}
          checking={held.checking || pulse?.checking === true}
          busy={publish.busy || held.discarding}
          online={online}
          mayPublish={publish.may}
          problem={publish.problem ?? held.problem}
          chief={chief}
          zone={zone}
          onCheck={check}
          onPublish={(card, why) =>
            void publish.publish(card, why).then((result) => {
              if (!result.ok) {
                kinHaptics.error();
                return again();
              }
              kinHaptics.success();
              openLive(value.space, result.asks);
            })
          }
          onConnect={() => navigation.navigate("KinConnections", { ...target })}
          onOpenLive={() => openLive(value.space)}
          onDiscard={
            held.mayDiscard
              ? () =>
                  void held.discard(value.rev).then((problem) => {
                    if (problem !== null) {
                      kinHaptics.error();
                      return Dialog.alert(problem);
                    }
                    kinHaptics.success();
                    if (value.over !== null) return openLive(value.space);
                    navigation.dispatch(StackActions.popTo("KinAllSpaces", target));
                  })
              : null
          }
        />
        {value.live === true || value.problems.length > 0 || studio === null ? null : (
          <>
            <EngineTryAs roles={studio.roles} role={role} onRole={setRole} />
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {gt`The records below are made up. To try changing them, open this draft on a computer.`}
            </Text>
          </>
        )}
      </View>
    );
  // A draft with mistakes in it has no page yet; what needs fixing still shows.
  if (page._tag !== "ready")
    return (
      <KinWorkFrame title={name} onBack={back} pull={pull}>
        {about}
        {value.problems.length > 0 ? (
          <Notice message={gt`There's no page to show until this is fixed.`} />
        ) : page._tag === "loading" ? (
          <KinSkeletonStatus label={gt`Loading`}>
            <KinWorkRowSkeletons />
          </KinSkeletonStatus>
        ) : page._tag === "refused" ? (
          <Notice
            icon="eye.slash"
            message={gt`This role can't open this page. Look at it as someone else.`}
          />
        ) : page._tag === "failed" ? (
          <KinLoadFailed
            title={gt`Couldn't load its page`}
            cause={page.cause}
            onRetry={page.refresh}
          />
        ) : (
          <Notice message={m(KIN_ENGINE_PAGE_COPY.goneSentence)} />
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
                onPress: () => setScreen(one.id),
              })),
      }}
      pull={pull}
      draft={about}
      onBack={back}
      onOpen={(row) =>
        navigation.dispatch(
          StackActions.push("KinEngineRecord", {
            ...target,
            space: draftId,
            draft: draftId,
            record: row.id,
            role,
          }),
        )
      }
      onOpenFile={nothing}
      onForm={nothing}
    />
  );
}
