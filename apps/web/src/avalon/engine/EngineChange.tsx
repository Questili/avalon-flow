import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useAvalonCheckOnArrival } from "@t3tools/client-runtime/avalon/engine/adjustForm";
import {
  AVALON_ENGINE_CHANGE_COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  AVALON_DRAFT_DISCARD,
  avalonDraftIsWrong,
  useAvalonDraftMoves,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import type { AvalonEngineCard, AvalonEnginePublishCard } from "@t3tools/contracts";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { AvalonConfirm } from "../AvalonConfirm";
import { toastAvalonUndo } from "../avalonUndoToast";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEngineRestore } from "./avalonEngineGovernHooks";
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
  /** Its card is open on the one saved then, 0 for whichever there is, null while it is put away. */
  readonly open: number | null;
  readonly onOpen: (open: boolean) => void;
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

/** A change to a live Space that waits: one line above its records, and its card once opened. */
export function EngineChange(props: EngineChangeProps) {
  const owner = useAvalonOwnerLevel(props.target.environmentId);
  if (!owner) return null;
  if (props.open !== null) return <EngineChangeCard {...props} made={props.open} />;
  return <EngineChangeNotice review={() => props.onOpen(true)} />;
}

export function EngineChangeNotice(props: {
  readonly review: () => void;
  readonly undo?: boolean;
  readonly message?: string;
  readonly busy?: boolean;
  readonly dismiss?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Alert variant="info" data-engine-change={props.message ? "newer" : "waits"}>
      <AlertTitle>{props.message ?? m(AVALON_ENGINE_CHANGE_COPY.waits)}</AlertTitle>
      <AlertAction>
        <Button size="xs" variant="outline" disabled={props.busy} onClick={props.review}>
          {props.undo ? gt`Undo` : m(AVALON_ENGINE_CHANGE_COPY.review)}
        </Button>
        {props.dismiss ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={m(AVALON_ENGINE_MANAGE_COPY.dismissNewer)}
            disabled={props.busy}
            onClick={props.dismiss}
          >
            <XIcon />
          </Button>
        ) : null}
      </AlertAction>
    </Alert>
  );
}

function EngineChangeCard(props: EngineChangeProps & { readonly made: number }) {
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
  const [discarding, setDiscarding] = useState(false);
  /** The card a tap was refused on. */
  const [refused, setRefused] = useState<string | null>(null);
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
  const fix = useEngineFixAsk(target, space.name);
  if (view === null || view.over === null || view.live === true) return null;

  const { over, rev } = view;
  const busy = publish.busy || read.discarding;
  const said = studio._tag === "ready" ? studio.value : null;
  const problem = publish.problem ?? read.problem;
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
    if (why === null) props.onOpen(false);
    else toastManager.add({ type: "error", title: why });
  };
  const { savedBy = null } = said ?? {};
  const outs = {
    by:
      savedBy === null || props.me == null || savedBy.id === props.me
        ? null
        : m(AVALON_ENGINE_CHANGE_COPY.by(savedBy.name)),
    onLater: () => props.onOpen(false),
    onDiscard: read.mayDiscard ? () => setDiscarding(true) : null,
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
          name={space.name}
          outs={outs}
          online={online}
          busy={busy || (isWrong && fix?.asking === true)}
          {...(isChecking
            ? { say: m(AVALON_ENGINE_CHANGE_COPY.checking), checked: read.checked }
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
          discarding
            ? {
                title: m(AVALON_DRAFT_DISCARD.titleChanges),
                detail: m(AVALON_DRAFT_DISCARD.detail),
                action: m(AVALON_DRAFT_DISCARD.action),
                destructive: true,
              }
            : null
        }
        onConfirm={() => void discard()}
        onClose={() => setDiscarding(false)}
      />
    </div>
  );
}
