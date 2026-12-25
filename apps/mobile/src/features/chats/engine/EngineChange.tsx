import { useNavigation } from "@react-navigation/native";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_ENGINE_CHANGE_COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  AVALON_DRAFT_DISCARD,
  avalonDraftStanding,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import type { AvalonEngineCard, AvalonEnginePublishCard } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { avalonHaptics } from "../avalonHaptics";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineChangeLines, EngineChecking, EngineProblems, EnginePublish } from "./EngineDraft";
import { useAvalonEngineRestore } from "./govern/useAvalonEngineGovern";
import {
  useAvalonEngineDraft,
  dismissAvalonEngineDone,
  sayAvalonEngineDone,
} from "./useAvalonEngine";
import {
  useAvalonEngineDraftStudio,
  useAvalonEnginePublish,
  useEngineAskChief,
} from "./useEngineBuild";

interface EngineChangeProps {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  readonly online: boolean;
  /** Its card is open on the one saved then, 0 for whichever there is, null while it is put away. */
  readonly open: number | null;
  /** Its card opens, or is put away, once live with the Spaces nobody has been given yet. */
  readonly onOpen: (open: boolean, asks?: ReadonlyArray<string>) => void;
}

/** A change to a live Space that waits for its owner: one line above its records, then its card. */
export function EngineChange(props: EngineChangeProps) {
  const m = useMessages();
  if (props.open !== null) return <EngineChangeCard {...props} made={props.open} />;
  return (
    <Notice
      icon="pencil"
      message={m(AVALON_ENGINE_CHANGE_COPY.waits)}
      action={{ label: m(AVALON_ENGINE_CHANGE_COPY.review), onPress: () => props.onOpen(true) }}
    />
  );
}

function EngineChangeCard(props: EngineChangeProps & { readonly made: number }) {
  const { target, space, online } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const read = useAvalonEngineDraft(target, space.space);
  const view = read.draft._tag === "ready" ? read.draft.value : null;
  const studio = useAvalonEngineDraftStudio(target, {
    draftId: space.space,
    rev: view?.rev ?? null,
    savedAt: view?.savedAt,
  });
  const publish = useAvalonEnginePublish(target);
  const restore = useAvalonEngineRestore(target);
  const chief = useEngineAskChief(target);
  const check = () => {
    publish.clear();
    read.check();
  };
  useAvalonCheckOnArrival({
    made: props.made,
    draft: view,
    online,
    refresh: read.refresh,
    check,
  });
  if (view === null || view.over === null || view.live === true) return null;

  const { over, rev } = view;
  const { report, problems } = avalonDraftStanding(view, read.progress);
  const busy = publish.busy || read.discarding;
  const said = studio._tag === "ready" ? studio.value : null;
  const lines = said?.sinceLive ?? [];
  const problem = publish.problem ?? read.problem;
  const say = (text: string, back: (() => void) | null) => sayAvalonEngineDone(target, text, back);
  const put = async (card: AvalonEnginePublishCard, why: string | undefined) => {
    const done = await publish.publish(card, why);
    if (!done.ok) {
      avalonHaptics.error();
      return read.refresh();
    }
    avalonHaptics.success();
    const { version } = done;
    say(
      m(AVALON_ENGINE_CHANGE_COPY.updated(space.name)),
      version === undefined
        ? null
        : () => {
            dismissAvalonEngineDone();
            void restore(space.space, over, version).then((back) => {
              if (!back.ok) return say(back.problem, null);
              if (back.value._tag === "asks") return;
              const says = avalonWentBackSays(m, back.value.says);
              say(`${m(AVALON_ENGINE_CHANGE_COPY.asItWas(space.name))}\n${says}`.trim(), null);
            });
          },
    );
    read.refreshShown();
    props.onOpen(false, done.asks);
  };
  const discard = async () => {
    const why = await read.discard(rev);
    if (why !== null) {
      avalonHaptics.error();
      return Dialog.alert(why);
    }
    avalonHaptics.success();
    props.onOpen(false);
  };
  return (
    <View className="gap-5">
      {read.checking ? (
        <>
          {lines.length === 0 ? null : (
            <ListSection title={m(AVALON_ENGINE_CHANGE_COPY.title)}>
              <EngineChangeLines lines={lines} />
            </ListSection>
          )}
          <EngineChecking progress={read.progress} detail={m(AVALON_ENGINE_CHANGE_COPY.checking)} />
        </>
      ) : problems.length > 0 ? (
        <EngineProblems
          name={space.name}
          problems={problems}
          blocked={busy || !online}
          chief={chief}
          onCheck={check}
        />
      ) : view.card !== null ? (
        <EnginePublish
          key={view.card.checkId}
          card={view.card}
          busy={busy}
          online={online}
          mayPublish={publish.may}
          problem={problem}
          onConnect={() => navigation.navigate("AvalonConnections", { ...target })}
          onPublish={(card, why) => void put(card, why)}
        />
      ) : (report === undefined || report.result === "passed") && problem === null ? (
        <ListSection title={m(AVALON_ENGINE_CHANGE_COPY.title)}>
          <EngineChangeLines lines={lines} />
          <ListActionRow
            icon="arrow.clockwise"
            tone="accent"
            label={m(AVALON_ENGINE_CHANGE_COPY.checkAgain)}
            disabled={busy || !online}
            onPress={check}
          />
        </ListSection>
      ) : (
        <Notice
          tone="danger"
          message={problem ?? m(AVALON_ENGINE_CHANGE_COPY.unfinished)}
          action={{
            label: m(AVALON_ENGINE_CHANGE_COPY.checkAgain),
            onPress: check,
            pending: busy || !online,
          }}
        />
      )}
      <ListSection
        {...(said?.savedBy == null
          ? {}
          : { footer: m(AVALON_ENGINE_CHANGE_COPY.by(said.savedBy.name)) })}
      >
        <ListActionRow
          icon="clock"
          label={m(AVALON_ENGINE_CHANGE_COPY.later)}
          onPress={() => props.onOpen(false)}
        />
        {read.mayDiscard ? (
          <ListActionRow
            icon="trash"
            tone="danger"
            label={m(AVALON_DRAFT_DISCARD.action)}
            disabled={busy || !online}
            onPress={() =>
              void Dialog.confirm({
                title: m(AVALON_DRAFT_DISCARD.titleChanges),
                message: m(AVALON_DRAFT_DISCARD.detail),
                confirmText: m(AVALON_DRAFT_DISCARD.action),
                destructive: true,
                onConfirm: () => void discard(),
              })
            }
          />
        ) : null}
      </ListSection>
    </View>
  );
}
