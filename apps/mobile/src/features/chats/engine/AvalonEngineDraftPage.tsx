import { StackActions, useNavigation } from "@react-navigation/native";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_DRAFT_OWNER,
  avalonDraftChanged,
  useAvalonDraftMoves,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../components/AvalonSkeletons";
import { AvalonWorkFrame } from "../components/AvalonWorkPieces";
import { useAvalonListPull } from "../components/useAvalonListPull";
import { avalonHaptics } from "../avalonHaptics";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineDraft, type EngineCardSaid } from "./EngineDraft";
import { EngineTryAs } from "./EngineTryAs";
import { EngineWaiting } from "./EngineWaiting";
import { EngineAskPeople } from "./govern/EngineAskPeople";
import { useAvalonEngineOwner } from "./govern/useAvalonEngineGovern";
import { AvalonEnginePage } from "./AvalonEnginePage";
import {
  useEngineAskChief,
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftTryPage,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
} from "./useEngineBuild";
import { useAvalonEngineDraft } from "./useAvalonEngine";

const nothing = () => {};

/** A Space being built: where it stands, its check, going live, and its pages over made-up records. */
export function AvalonEngineDraftPage(props: {
  readonly target: AvalonWorkTarget;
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
  const owner = useAvalonEngineOwner(target.environmentId);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const { zone } = useAvalonWorkZone(target);
  const [screen, setScreen] = useState(props.screen);
  const [role, setRole] = useState(props.role ?? AVALON_DRAFT_OWNER);
  /** Goes up when someone else saves the draft, whose made-up records then start again. */
  const [version, setVersion] = useState(0);
  const [changed, setChanged] = useState<string | null>(null);
  /** What just went live with nobody but owners in it. */
  const [asks, setAsks] = useState<ReadonlyArray<string>>([]);
  const [said, setSaid] = useState<EngineCardSaid | null>(null);

  const held = useAvalonEngineDraft(target, draftId);
  const { draft } = held;
  const view = draft._tag === "ready" ? draft.value : null;
  const rev = view?.rev ?? null;
  const { refresh: refreshStudio, ...read } = useAvalonEngineDraftStudio(target, { draftId, rev });
  const studio = read._tag === "ready" ? read.value : null;
  const pulse = useAvalonEngineDraftWatch(target, draftId, owner && draft._tag !== "refused");
  const page = useAvalonEngineDraftTryPage(target, {
    draftId,
    rev,
    enabled: view !== null && view.problems.length === 0,
    ...(role === AVALON_DRAFT_OWNER ? {} : { role }),
    ...(record === undefined ? { screen } : { record }),
    version,
  });
  const publish = useAvalonEnginePublish(target);
  const chief = useEngineAskChief(target);
  const again = () => {
    held.refresh();
    refreshStudio();
  };
  const pull = useAvalonListPull(false, () => {
    again();
    page.refresh();
  });
  useAvalonDraftMoves(pulse, (now, saved) => {
    if (saved) {
      setVersion((count) => count + 1);
      setChanged(avalonDraftChanged(m, now));
    }
    again();
  });
  const check = () => {
    publish.clear();
    held.check();
  };
  useAvalonCheckOnArrival({
    made: props.made ?? null,
    draft: view,
    online,
    refresh: held.refresh,
    check,
  });

  const back = () => navigation.goBack();
  if (draft._tag === "refused")
    return (
      <AvalonWorkFrame title={gt`Draft`} onBack={back}>
        <EmptyState
          variant="plain"
          title={gt`Only an owner can build Spaces`}
          detail={gt`Ask an owner to look at this draft and publish it.`}
        />
      </AvalonWorkFrame>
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
          busy={publish.busy}
          online={online}
          mayPublish={publish.may}
          problem={publish.problem ?? held.problem}
          chief={chief}
          zone={zone}
          said={said}
          onSaid={setSaid}
          onCheck={check}
          onPublish={(card, answer, why) =>
            void publish.publish(card, answer, why).then((result) => {
              if (result.ok) {
                avalonHaptics.success();
                setAsks(result.asks ?? []);
              } else avalonHaptics.error();
              again();
            })
          }
          onConnect={() => navigation.navigate("AvalonConnections", { ...target })}
          onOpenLive={() =>
            navigation.dispatch(
              StackActions.replace("AvalonEngine", { ...target, space: value.space }),
            )
          }
        />
        {asks.length === 0 ? null : (
          <EngineAskPeople
            target={target}
            spaces={asks}
            online={online}
            onDone={() => setAsks([])}
          />
        )}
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
      <AvalonWorkFrame title={name} onBack={back} pull={pull}>
        {about}
        {value.problems.length > 0 ? (
          <Notice message={gt`There's no page to show until this is fixed.`} />
        ) : page._tag === "loading" ? (
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        ) : page._tag === "refused" ? (
          <Notice
            icon="eye.slash"
            message={gt`This role can't open this page. Look at it as someone else.`}
          />
        ) : page._tag === "failed" ? (
          <AvalonLoadFailed
            title={gt`Couldn't load its page`}
            cause={page.cause}
            onRetry={page.refresh}
          />
        ) : (
          <Notice message={gt`This isn't here any more.`} />
        )}
      </AvalonWorkFrame>
    );
  return (
    <AvalonEnginePage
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
          StackActions.push("AvalonEngineRecord", {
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
