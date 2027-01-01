import { useNavigation } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_ENGINE_CHANGE_COPY,
  avalonCheckProblem,
  avalonUpdateAsk,
  avalonUpdateConflicts,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  AVALON_DRAFT_DISCARD,
  avalonDraftFixAsk,
  avalonDraftIsWrong,
  useAvalonDraftGone,
  useAvalonDraftMoves,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import type { AvalonEngineCard, AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { avalonHaptics } from "../avalonHaptics";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../state/useAvalonWork";
import { retryAvalonAccess } from "../state/avalonClient";
import { EngineChangeWaits, EnginePublish } from "./EngineChangeCard";
import { engineChangeGap } from "./engineDraftWays";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { sayAvalonEngineDone } from "./engineDone";
import { EngineNewerOffer } from "./govern/EngineNewerReady";
import { useAvalonEngineNewer, useAvalonEngineRestore } from "./govern/useAvalonEngineGovern";
import { useAvalonEngineDraft } from "./useAvalonEngine";
import {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
  useEngineAskChief,
} from "./useEngineBuild";
import { useAvalonSheetDiscard } from "../components/AvalonWorkPieces";

interface EngineChangeProps {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  readonly online: boolean;
  /** An offer, the change Settings just saved, or 0 for the current draft. */
  readonly open: number | "offer";
  readonly onClose: () => void;
  /** Live, with Spaces nobody has been given yet. */
  readonly onLive: (asks: ReadonlyArray<string> | undefined) => void;
}

export function EngineChange(props: EngineChangeProps) {
  const m = useMessages();
  const [made, setMade] = useState(props.open);
  const update = useAvalonEngineNewer(props.target, made === "offer" ? props.space.space : null);
  const offer = made === "offer" && !update.starter;
  /** The note for the change's history. */
  const [why, setWhy] = useState<string | null>(null);
  const discard = useAvalonSheetDiscard((why ?? "").trim() !== "");
  const publish = useAvalonEnginePublish(props.target);
  const title = m(
    offer
      ? AVALON_ENGINE_CHANGE_COPY.offer(props.space.name)
      : AVALON_ENGINE_CHANGE_COPY.changesIn(props.space.name),
  );
  const content = offer ? (
    <EngineNewerOffer
      target={props.target}
      name={props.space.name}
      online={props.online}
      update={update}
      onTaken={setMade}
      onClose={props.onClose}
    />
  ) : (
    <EngineChangeCard
      {...props}
      made={made === "offer" ? 0 : made}
      update={update}
      publish={publish}
      why={why}
      onWhy={setWhy}
      onAskClose={discard.onCloseRequest ?? props.onClose}
    />
  );
  return (
    <Sheet
      title={title}
      {...discard}
      onClose={props.onClose}
      dismissDisabled={update.busy || publish.busy}
    >
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, gap: 16 }}>
        {content}
      </SheetScrollView>
    </Sheet>
  );
}

function EngineChangeCard(
  props: EngineChangeProps & {
    readonly made: number;
    readonly update: ReturnType<typeof useAvalonEngineNewer>;
    readonly publish: ReturnType<typeof useAvalonEnginePublish>;
    readonly why: string | null;
    readonly onWhy: (why: string | null) => void;
    /** Close, asking first when the note isn't sent. */
    readonly onAskClose: () => void;
  },
) {
  const { target, space, online } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const read = useAvalonEngineDraft(target, space.space);
  const watch = useAvalonEngineDraftWatch(target, space.space);
  useAvalonDraftMoves(watch._tag === "ready" ? watch.value : null, read.refresh);
  const view = read.draft._tag === "ready" ? read.draft.value : null;
  const studio = useAvalonEngineDraftStudio(target, {
    draftId: space.space,
    rev: view?.rev ?? null,
    savedAt: view?.savedAt,
  });
  const { publish } = props;
  const restore = useAvalonEngineRestore(target);
  const chief = useEngineAskChief(target);
  const { names } = useAvalonWorkDirectory(target, true);
  /** The card a tap was refused on. */
  const [refused, setRefused] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const check = () => {
    props.update.clear();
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
  useAvalonDraftGone(read.draft._tag === "gone" && !read.discarding, read.refreshShown);
  if (read.draft._tag !== "ready") {
    const { say, retry } = engineChangeGap(m, read.draft);
    return (
      <EngineChangeWaits
        outs={{ by: null, onClose: props.onAskClose, onDiscard: null }}
        online={online}
        busy={retrying}
        say={say}
        act={
          retry
            ? {
                label: m(AVALON_RETRY),
                run: () => {
                  props.update.clear();
                  setRetrying(true);
                  retryAvalonAccess(target.environmentId);
                  void read.refresh().finally(() => setRetrying(false));
                },
              }
            : undefined
        }
      />
    );
  }
  if (view === null || view.over === null || view.live === true)
    return (
      <EngineChangeWaits
        outs={{ by: null, onClose: props.onAskClose, onDiscard: null }}
        online
        busy={false}
        say={m(AVALON_ENGINE_CHANGE_COPY.sameAsLive)}
      />
    );

  const { over, rev } = view;
  const starter = view.starterUpdate === true;
  const conflicts = avalonUpdateConflicts(view);
  const busy = publish.busy || read.discarding || props.update.busy;
  const said = studio._tag === "ready" ? studio.value : null;
  const problem = props.update.problem ?? publish.problem ?? read.problem;
  const put = async (card: AvalonEnginePublishCard, why: string | undefined) => {
    const done = await publish.publish(card, why);
    if (!done.ok) {
      avalonHaptics.error();
      setRefused(card.checkId);
      return read.refresh();
    }
    avalonHaptics.success();
    props.onWhy(null);
    const { version } = done;
    sayAvalonEngineDone(
      { ...target, space: space.space },
      m(AVALON_ENGINE_CHANGE_COPY.updated(space.name)),
      version === undefined
        ? null
        : async () => {
            const back = await restore(space.space, over, version);
            if (!back.ok) return back.problem;
            if (back.value._tag === "asks") return null;
            const says = avalonWentBackSays(m, back.value.says);
            return `${m(AVALON_ENGINE_CHANGE_COPY.asItWas(space.name))}\n${says}`.trim();
          },
    );
    read.refreshShown();
    props.onLive(done.asks);
  };
  const discard = async () => {
    const why = await read.discard(rev);
    if (why !== null) {
      avalonHaptics.error();
      return Dialog.alert(why);
    }
    avalonHaptics.success();
    props.onClose();
  };
  const keep = async () => {
    if (await props.update.keep(view)) {
      read.refreshShown();
      props.onClose();
    } else read.refresh();
  };
  const { savedBy = null } = said ?? {};
  const outs = {
    by:
      starter || savedBy === null || names.me == null || savedBy.id === names.me
        ? null
        : m(AVALON_ENGINE_CHANGE_COPY.by(savedBy.name)),
    onClose: props.onAskClose,
    starter,
    askProblem: conflicts && chief ? chief.problem : null,
    onAsk:
      conflicts && chief ? () => chief.ask(avalonUpdateAsk(m, space.name, conflicts)) : undefined,
    onKeep: starter && props.update.mayDismiss && read.mayDiscard ? () => void keep() : undefined,
    onDiscard:
      !starter && read.mayDiscard
        ? () =>
            void Dialog.confirm({
              title: m(AVALON_DRAFT_DISCARD.titleChanges),
              message: m(AVALON_DRAFT_DISCARD.detail),
              confirmText: m(AVALON_ENGINE_CHANGE_COPY.discardDraft),
              destructive: true,
              onConfirm: () => void discard(),
            })
        : null,
  };
  if (view.card !== null && !read.checking) {
    const moved = refused !== null && refused !== view.card.checkId;
    return (
      <EnginePublish
        key={view.card.checkId}
        card={view.card}
        busy={busy}
        online={online}
        mayPublish={publish.may}
        problem={moved ? null : problem}
        moved={moved}
        outs={outs}
        why={props.why}
        onWhy={props.onWhy}
        onConnect={() => navigation.navigate("AvalonConnections", { ...target })}
        onPublish={(card, why) => void put(card, why)}
      />
    );
  }
  const isWrong = !read.checking && problem === null && avalonDraftIsWrong(view);
  const isChecking = read.checking || (problem === null && !isWrong);
  return (
    <EngineChangeWaits
      outs={outs}
      online={online}
      busy={busy || (isWrong && chief?.busy === true)}
      {...(isChecking
        ? { say: m(AVALON_ENGINE_CHANGE_COPY.checking), checked: read.checked }
        : starter
          ? {
              say: problem ?? avalonCheckProblem(m, view),
              act: { label: m(AVALON_RETRY), run: check },
            }
          : isWrong
            ? {
                say: m(AVALON_ENGINE_CHANGE_COPY.wrong),
                act:
                  chief === null
                    ? undefined
                    : {
                        label: m(AVALON_READY_MADE_COPY.send),
                        run: () => chief.ask(avalonDraftFixAsk(m, space.name)),
                      },
              }
            : { say: problem ?? "", act: { label: m(AVALON_RETRY), run: check } })}
    />
  );
}
