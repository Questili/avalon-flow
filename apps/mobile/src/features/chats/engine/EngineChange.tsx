import { useNavigation } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_ENGINE_CHANGE_COPY,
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
import type { AvalonEngineCard, AvalonEnginePublishCard } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { avalonHaptics } from "../avalonHaptics";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../state/useAvalonWork";
import { retryAvalonAccess } from "../state/avalonClient";
import { EngineChangeWaits, EnginePublish } from "./EngineChangeCard";
import { engineChangeGap } from "./engineDraftWays";
import { EngineChangeNotice } from "./govern/EngineGovernParts";
import { useAvalonEngineRestore } from "./govern/useAvalonEngineGovern";
import {
  useAvalonEngineDraft,
  dismissAvalonEngineDone,
  sayAvalonEngineDone,
} from "./useAvalonEngine";
import {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
  useEngineAskChief,
} from "./useEngineBuild";

interface EngineChangeProps {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  readonly online: boolean;
  /** Its card is open on the one saved then, 0 for whichever there is, null while it is put away. */
  readonly open: number | null;
  readonly onOpen: (open: boolean) => void;
  /** Live, with Spaces nobody has been given yet. */
  readonly onLive: (asks: ReadonlyArray<string> | undefined) => void;
}

/** A change to a live Space that waits for its owner: one line above its records, then its card. */
export function EngineChange(props: EngineChangeProps) {
  if (props.open !== null) return <EngineChangeCard {...props} made={props.open} />;
  return <EngineChangeNotice review={() => props.onOpen(true)} />;
}

function EngineChangeCard(props: EngineChangeProps & { readonly made: number }) {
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
  const publish = useAvalonEnginePublish(target);
  const restore = useAvalonEngineRestore(target);
  const chief = useEngineAskChief(target);
  const { names } = useAvalonWorkDirectory(target, true);
  /** The card a tap was refused on. */
  const [refused, setRefused] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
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
  useAvalonDraftGone(read.draft._tag === "gone" && !read.discarding, read.refreshShown);
  if (read.draft._tag !== "ready") {
    const { say, retry } = engineChangeGap(m, read.draft);
    return (
      <EngineChangeWaits
        name={space.name}
        outs={{ by: null, onLater: () => props.onOpen(false), onDiscard: null }}
        online={online}
        busy={retrying}
        say={say}
        act={
          retry
            ? {
                label: m(AVALON_RETRY),
                run: () => {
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
  // Live by now: its line over the records goes with the next list of what waits.
  if (view === null || view.over === null || view.live === true) return null;

  const { over, rev } = view;
  const busy = publish.busy || read.discarding;
  const said = studio._tag === "ready" ? studio.value : null;
  const problem = publish.problem ?? read.problem;
  const say = (text: string, back: (() => void) | null) => sayAvalonEngineDone(target, text, back);
  const put = async (card: AvalonEnginePublishCard, why: string | undefined) => {
    const done = await publish.publish(card, why);
    if (!done.ok) {
      avalonHaptics.error();
      setRefused(card.checkId);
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
    props.onLive(done.asks);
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
  const { savedBy = null } = said ?? {};
  const outs = {
    by:
      savedBy === null || names.me == null || savedBy.id === names.me
        ? null
        : m(AVALON_ENGINE_CHANGE_COPY.by(savedBy.name)),
    onLater: () => props.onOpen(false),
    onDiscard: read.mayDiscard
      ? () =>
          void Dialog.confirm({
            title: m(AVALON_DRAFT_DISCARD.titleChanges),
            message: m(AVALON_DRAFT_DISCARD.detail),
            confirmText: m(AVALON_DRAFT_DISCARD.action),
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
        onConnect={() => navigation.navigate("AvalonConnections", { ...target })}
        onPublish={(card, why) => void put(card, why)}
      />
    );
  }
  const isWrong = !read.checking && problem === null && avalonDraftIsWrong(view);
  const isChecking = read.checking || (problem === null && !isWrong);
  return (
    <EngineChangeWaits
      name={space.name}
      outs={outs}
      online={online}
      busy={busy || (isWrong && chief?.busy === true)}
      {...(isChecking
        ? { say: m(AVALON_ENGINE_CHANGE_COPY.checking), checked: read.checked }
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
