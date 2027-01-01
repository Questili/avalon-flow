import { useAtomValue } from "@effect/atom-react";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_RETRY,
  AVALON_READ_COPY,
  avalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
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
  avalonDraftIsWrong,
  useAvalonDraftGone,
  useAvalonDraftMoves,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import type { AvalonEngineCard, AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { useRef, useState } from "react";

import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { useAvalonAskChief } from "../avalonNavSpaces";
import { EngineNewerOffer } from "./EngineNewerReady";
import { toastManager } from "../../components/ui/toast";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { AvalonConfirm } from "../AvalonConfirm";
import { useAvalonModalCloseGuardHost } from "../AvalonRouteModalGuard";
import { toastAvalonUndo } from "../avalonUndoToast";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEngineNewer, useAvalonEngineRestore } from "./avalonEngineGovernHooks";
import { avalonEngineShownAtom, useAvalonEngineDraft } from "./avalonEngineHooks";
import {
  useAvalonEngineDraftStudio,
  useAvalonEngineDraftWatch,
  useAvalonEnginePublish,
} from "./build/avalonEngineBuildHooks";
import { useEngineFixAsk } from "./build/EngineDraftWrong";
import { EngineChangeWaits, EnginePublish } from "./EngineChangeCard";

export interface EngineChangeProps {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  readonly online: boolean;
  /** An offer, the change Settings just saved, or 0 for the current draft. */
  readonly open: number | "offer";
  readonly onClose: () => void;
  /** Who is looking, once known, so only someone else's change says whose it is. */
  readonly me: string | null | undefined;
  /** Live, with Spaces nobody has been given yet. */
  readonly onLive: (asks: ReadonlyArray<string>) => void;
}

/** Whether a change to this live Space waits for its owner. */
export const useEngineChangeWaits = (target: AvalonWorkTarget, space: string) =>
  useAtomValue(avalonEngineShownAtom(target)).drafts.some(
    (one) => one.changes && one.draftId === space,
  );

export function EngineChange(props: EngineChangeProps) {
  const m = useMessages();
  const [made, setMade] = useState(props.open);
  const update = useAvalonEngineNewer(props.target, made === "offer" ? props.space.space : null);
  const offer = made === "offer" && !update.starter;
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
    <EngineChangeCard {...props} made={made === "offer" ? 0 : made} update={update} />
  );
  const popup = useRef<HTMLDivElement>(null);
  const guard = useAvalonModalCloseGuardHost(popup, (open) => open || props.onClose());
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open || update.busy || guard.holds(details)) return;
        props.onClose();
      }}
    >
      <DialogPopup ref={popup} showCloseButton={!update.busy}>
        <DialogHeader>
          <DialogTitle className="me-7">{title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>{guard.provide(content)}</DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function EngineChangeCard(
  props: EngineChangeProps & {
    readonly made: number;
    readonly update: ReturnType<typeof useAvalonEngineNewer>;
  },
) {
  const { target, space, online } = props;
  const m = useMessages();
  const router = useRouter();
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
  const [discarding, setDiscarding] = useState<number | null>(null);
  /** The card a tap was refused on. */
  const [refused, setRefused] = useState<string | null>(null);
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
  const fix = useEngineFixAsk(target, space.name);
  const chief = useAvalonAskChief(target);
  useAvalonDraftGone(read.draft._tag === "gone" && !read.discarding, read.refreshShown);
  if (read.draft._tag !== "ready") {
    const failed = read.draft._tag === "failed";
    return (
      <EngineChangeWaits
        outs={{ by: null, onClose: props.onClose, onDiscard: null }}
        online={online}
        busy={false}
        say={
          read.draft._tag === "failed"
            ? avalonFailure(read.draft.cause, m(AVALON_ENGINE_CHANGE_COPY.wrong), undefined, m).text
            : m(
                read.draft._tag === "loading"
                  ? AVALON_READ_COPY.loading
                  : read.draft._tag === "gone"
                    ? AVALON_DRAFT_DISCARD.gone
                    : AVALON_READ_COPY.refused,
              )
        }
        act={
          failed
            ? {
                label: m(AVALON_RETRY),
                run: () => {
                  props.update.clear();
                  void read.refresh();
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
        outs={{ by: null, onClose: props.onClose, onDiscard: null }}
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
      setRefused(card.checkId);
      return read.refresh();
    }
    const { version } = done;
    props.onLive(done.asks ?? []);
    read.refreshShown();
    toastAvalonUndo({
      place: { ...target, personId: props.me ?? undefined },
      space: space.space,
      title: m(AVALON_ENGINE_CHANGE_COPY.updated(space.name)),
      timeout: AVALON_UNDO_MS,
      undone: m(AVALON_ENGINE_CHANGE_COPY.asItWas(space.name)),
      undo:
        version === undefined
          ? null
          : async () => {
              const back = await restore(space.space, over, version);
              if (!back.ok) return back.problem;
              return back.value._tag === "live"
                ? { detail: avalonWentBackSays(m, back.value.says) }
                : undefined;
            },
    });
  };
  const discard = async () => {
    const why = await read.discard(rev);
    if (why === null) props.onClose();
    else toastManager.add({ type: "error", title: why });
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
      starter || savedBy === null || props.me == null || savedBy.id === props.me
        ? null
        : m(AVALON_ENGINE_CHANGE_COPY.by(savedBy.name)),
    onClose: props.onClose,
    starter,
    onAsk:
      conflicts && chief
        ? async () => {
            const why = await chief(avalonUpdateAsk(m, space.name, conflicts));
            if (why) toastManager.add({ type: "error", title: why });
          }
        : undefined,
    onKeep: starter && props.update.mayDismiss && read.mayDiscard ? () => void keep() : undefined,
    onDiscard: !starter && read.mayDiscard ? () => setDiscarding(rev) : null,
  };
  const isWrong = !read.checking && problem === null && avalonDraftIsWrong(view);
  const isChecking = read.checking || (problem === null && !isWrong);
  const moved = view.card !== null && refused !== null && refused !== view.card.checkId;
  return (
    <div className="flex flex-col gap-2" data-engine-change="card">
      {view.card !== null && !read.checking ? (
        <EnginePublish
          key={view.card.checkId}
          card={view.card}
          busy={busy}
          online={online}
          mayPublish={publish.may}
          problem={moved ? null : problem}
          moved={moved}
          outs={outs}
          onConnect={() => openAvalonSettings(router.history, "connections")}
          onPublish={(card, why) => void put(card, why)}
        />
      ) : (
        <EngineChangeWaits
          outs={outs}
          online={online}
          busy={busy || (isWrong && fix?.asking === true)}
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
                      fix === null
                        ? undefined
                        : { label: m(AVALON_READY_MADE_COPY.send), run: () => void fix.ask() },
                  }
                : { say: problem ?? "", act: { label: m(AVALON_RETRY), run: check } })}
        />
      )}
      <AvalonConfirm
        ask={
          !starter && discarding === rev
            ? {
                title: m(AVALON_DRAFT_DISCARD.titleChanges),
                detail: m(AVALON_DRAFT_DISCARD.detail),
                action: m(AVALON_ENGINE_CHANGE_COPY.discardDraft),
                destructive: true,
              }
            : null
        }
        onConfirm={() => void discard()}
        onClose={() => setDiscarding(null)}
      />
    </div>
  );
}
