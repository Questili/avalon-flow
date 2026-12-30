import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_DRAFT_DISCARD,
  AVALON_NOT_LIVE_YET,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import type {
  AvalonEngineDraftView,
  AvalonEnginePublishCard,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineDraftStudio } from "@t3tools/contracts/avalonEngineBuild";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react";
import { EyeIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { EngineIcon } from "./engineIcon";
import { DraftChangesCard } from "./build/DraftChangesCard";
import { EnginePublish } from "./EngineChangeCard";

/** What a Space nobody uses yet says about itself, above its samples. */
export function EngineDraftFrame(props: {
  readonly draft: AvalonEngineDraftView;
  readonly studio: AvalonEngineDraftStudio | null;
  readonly viewers: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** Set when another person or agent saved a newer revision while this page was open. */
  readonly updatedNotice: string | null;
  readonly onDismissUpdated: () => void;
  /** A check is under way, whoever started it. */
  readonly checking: boolean;
  readonly busy: boolean;
  readonly online: boolean;
  /** Whether this device may publish Spaces. */
  readonly mayPublish: boolean;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  readonly onOpenLive: () => void;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
  /** Throws the draft away; null where this device may not. */
  readonly onDiscard: (() => void) | null;
}) {
  const { draft, studio, viewers, checking } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [discarding, setDiscarding] = useState(false);

  const blocked = props.busy || !props.online;
  const savedAt =
    studio !== null && studio.savedAt > 0
      ? formatAvalonWhen(studio.savedAt, "dateTimeYear", { locale })
      : null;

  if (draft.live === true) {
    return (
      <Alert variant="success" data-engine-draft>
        <AlertTitle>{m(AVALON_ENGINE_PAGE_COPY.thisIsLive)}</AlertTitle>
        <AlertDescription>{gt`People who may open it will find it under Spaces.`}</AlertDescription>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={props.onOpenLive}>
            {gt`Open it`}
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-engine-draft>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <Badge size="sm" variant="info">
            <EngineIcon icon={draft.icon} />
            {draft.backTo !== undefined
              ? gt`Restoring version ${{ version: draft.backTo }}`
              : m(AVALON_NOT_LIVE_YET)}
          </Badge>
          {studio?.savedBy == null ? null : (
            <span>
              {savedAt === null
                ? gt`Last changed by ${{ name: studio.savedBy.name }}`
                : gt`Last changed by ${{ name: studio.savedBy.name }}, ${{ when: savedAt }}`}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {viewers.length > 0 ? (
            <Badge size="sm" variant="outline" data-engine-draft-viewers>
              <EyeIcon aria-hidden />
              {viewers.length === 1 && viewers[0] !== undefined
                ? gt`${{ name: viewers[0].name }} is also looking`
                : gt`${{ count: viewers.length }} others are also looking`}
            </Badge>
          ) : null}
          {props.onDiscard === null ? null : (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={blocked}
              onClick={() => setDiscarding(true)}
            >
              {m(AVALON_DRAFT_DISCARD.action)}
            </Button>
          )}
        </div>
      </div>
      <AvalonConfirm
        ask={
          discarding
            ? {
                title: m(AVALON_DRAFT_DISCARD.title),
                detail: m(AVALON_DRAFT_DISCARD.detail),
                action: m(AVALON_DRAFT_DISCARD.action),
                destructive: true,
              }
            : null
        }
        onConfirm={() => props.onDiscard?.()}
        onClose={() => setDiscarding(false)}
      />

      {props.updatedNotice === null ? null : (
        <Alert variant="info" data-engine-draft-updated>
          <RefreshCwIcon />
          <AlertDescription>{props.updatedNotice}</AlertDescription>
          <AlertAction>
            <Button size="xs" variant="ghost-muted" onClick={props.onDismissUpdated}>
              {gt`Dismiss`}
            </Button>
          </AlertAction>
        </Alert>
      )}

      {studio === null ? null : <DraftChangesCard key={draft.rev} lines={studio.sinceLast} />}

      {checking ? (
        <p role="status" className="text-sm text-muted-foreground">
          {m(AVALON_ENGINE_CHANGE_COPY.checkingNew)}
        </p>
      ) : draft.card !== null ? (
        <EnginePublish
          key={draft.card.checkId}
          card={draft.card}
          busy={props.busy}
          online={props.online}
          mayPublish={props.mayPublish}
          problem={props.problem}
          onConnect={props.onConnect}
          onPublish={props.onPublish}
        />
      ) : props.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{props.problem}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
