import { useAtomValue } from "@effect/atom-react";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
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
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { AvalonConfirm } from "../AvalonConfirm";
import { toastAvalonUndo } from "../avalonUndoToast";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEngineRestore } from "./avalonEngineGovernHooks";
import { avalonEngineShownAtom, useAvalonEngineDraft } from "./avalonEngineHooks";
import { useAvalonEngineDraftStudio, useAvalonEnginePublish } from "./build/avalonEngineBuildHooks";
import { DraftCheckProgress } from "./build/DraftCheckProgress";
import { DraftProblemsCard } from "./build/DraftProblemsCard";
import { useAskDraftFix } from "./build/useAskDraftFix";
import { EngineChangeLines, EnginePublish } from "./EngineDraft";

export interface EngineChangeProps {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  readonly online: boolean;
  /** Its card is open on the one saved then, 0 for whichever there is, null while it is put away. */
  readonly open: number | null;
  readonly onOpen: (open: boolean) => void;
  /** Live, with Spaces nobody has been given yet. */
  readonly onAsks: (asks: ReadonlyArray<string>) => void;
}

/** Whether a change to this live Space waits for its owner. */
export const useEngineChangeWaits = (target: AvalonWorkTarget, space: string) =>
  useAtomValue(avalonEngineShownAtom(target)).drafts.some(
    (one) => one.changes && one.draftId === space,
  );

/** A change to a live Space that waits: one line above its records, and its card once opened. */
export function EngineChange(props: EngineChangeProps) {
  const m = useMessages();
  const owner = useAvalonOwnerLevel(props.target.environmentId);
  if (!owner) return null;
  if (props.open !== null) return <EngineChangeCard {...props} made={props.open} />;
  return (
    <Alert variant="info" data-engine-change="waits">
      <AlertTitle>{m(AVALON_ENGINE_CHANGE_COPY.waits)}</AlertTitle>
      <AlertAction>
        <Button size="xs" variant="outline" onClick={() => props.onOpen(true)}>
          {m(AVALON_ENGINE_CHANGE_COPY.review)}
        </Button>
      </AlertAction>
    </Alert>
  );
}

function EngineChangeCard(props: EngineChangeProps & { readonly made: number }) {
  const { target, space, online } = props;
  const m = useMessages();
  const router = useRouter();
  const read = useAvalonEngineDraft(target, space.space);
  const view = read.draft._tag === "ready" ? read.draft.value : null;
  const studio = useAvalonEngineDraftStudio(target, {
    draftId: space.space,
    rev: view?.rev ?? null,
    savedAt: view?.savedAt,
  });
  const publish = useAvalonEnginePublish(target);
  const restore = useAvalonEngineRestore(target);
  const fixes = useAskDraftFix(target, space.name);
  const [discarding, setDiscarding] = useState(false);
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
  const problem = publish.problem ?? read.problem;
  const put = async (card: AvalonEnginePublishCard, why: string | undefined) => {
    const done = await publish.publish(card, why);
    if (!done.ok) return;
    props.onOpen(false);
    read.refreshShown();
    if (done.asks !== undefined && done.asks.length > 0) props.onAsks(done.asks);
    const { version } = done;
    toastAvalonUndo({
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
  return (
    <div className="flex flex-col gap-2" data-engine-change="card">
      {read.checking ? (
        <DraftCheckProgress
          title={m(AVALON_ENGINE_CHANGE_COPY.title)}
          detail={m(AVALON_ENGINE_CHANGE_COPY.checking)}
          progress={read.progress}
        >
          <EngineChangeLines lines={said?.sinceLive ?? []} />
        </DraftCheckProgress>
      ) : problems.length > 0 ? (
        <DraftProblemsCard
          problems={problems}
          blocked={busy || !online}
          onCheck={check}
          {...fixes}
        />
      ) : view.card !== null ? (
        <EnginePublish
          key={view.card.checkId}
          card={view.card}
          busy={busy}
          online={online}
          mayPublish={publish.may}
          problem={problem}
          onConnect={() => openAvalonSettings(router.history, "connections")}
          onPublish={(card, why) => void put(card, why)}
        />
      ) : (report === undefined || report.result === "passed") && problem === null ? (
        <SpaceSurface className="flex flex-col gap-3 px-4 py-4 sm:px-5" data-engine-change="ready">
          <SpaceHeading title={m(AVALON_ENGINE_CHANGE_COPY.title)} />
          <EngineChangeLines lines={said?.sinceLive ?? []} />
          <Button
            size="sm"
            variant="outline"
            className="self-end"
            disabled={busy || !online}
            onClick={check}
          >
            {m(AVALON_ENGINE_CHANGE_COPY.checkAgain)}
          </Button>
        </SpaceSurface>
      ) : (
        <Alert variant="warning">
          <AlertDescription>{problem ?? m(AVALON_ENGINE_CHANGE_COPY.unfinished)}</AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" disabled={busy || !online} onClick={check}>
              {m(AVALON_ENGINE_CHANGE_COPY.checkAgain)}
            </Button>
          </AlertAction>
        </Alert>
      )}
      <div className="flex flex-wrap items-center justify-end gap-1.5 px-1">
        {said?.savedBy == null ? null : (
          <span className="me-auto text-xs text-muted-foreground">
            {m(AVALON_ENGINE_CHANGE_COPY.by(said.savedBy.name))}
          </span>
        )}
        {read.mayDiscard ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={busy || !online}
            onClick={() => setDiscarding(true)}
          >
            {m(AVALON_DRAFT_DISCARD.action)}
          </Button>
        ) : null}
        <Button size="xs" variant="ghost-muted" onClick={() => props.onOpen(false)}>
          {m(AVALON_ENGINE_CHANGE_COPY.later)}
        </Button>
      </div>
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
