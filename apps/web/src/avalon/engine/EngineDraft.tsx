import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_DRAFT_DISCARD,
  avalonDraftStanding,
  type AvalonEngineProblem,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import {
  formatAvalonWhen,
  type AvalonEngineCheckProgress,
  type AvalonEngineDraftStudio,
  type AvalonEngineDraftView,
  type AvalonEnginePublishCard,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { EyeIcon, RefreshCwIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { EngineIcon } from "./engineIcon";
import { NeedRow } from "./EngineNeeds";
import { DraftChangesCard } from "./build/DraftChangesCard";
import { DraftCheckProgress } from "./build/DraftCheckProgress";
import { DraftProblemsCard } from "./build/DraftProblemsCard";

/** What a draft says about itself, above its interactive sample preview. */
export function EngineDraftFrame(props: {
  readonly draft: AvalonEngineDraftView;
  readonly studio: AvalonEngineDraftStudio | null;
  readonly viewers: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** Set when another person or agent saved a newer revision while this page was open. */
  readonly updatedNotice: string | null;
  readonly onDismissUpdated: () => void;
  readonly progress: AvalonEngineCheckProgress | null;
  /** A check is under way, whoever started it. */
  readonly checking: boolean;
  readonly busy: boolean;
  readonly online: boolean;
  /** Whether this device may publish Spaces. */
  readonly mayPublish: boolean;
  readonly zone: string | undefined;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  readonly onCheck: () => void;
  /** Hands one specific problem to the Chief of staff; null when nobody can. */
  readonly onFixOne: ((problem: AvalonEngineProblem) => void) | null;
  /** Hands all problems to the Chief of staff; null when nobody can. */
  readonly onFixAll: (() => void) | null;
  readonly onOpenLive: () => void;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
  /** Throws the draft away; null where this device may not. */
  readonly onDiscard: (() => void) | null;
}) {
  const { draft, studio, viewers, progress, checking } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [discarding, setDiscarding] = useState(false);
  const { report, problems } = avalonDraftStanding(draft, progress);
  const blocked = props.busy || !props.online;
  const passed = report?.result === "passed";
  const again = report?.result === "unfinished";
  const savedAt =
    studio !== null && studio.savedAt > 0
      ? formatAvalonWhen(studio.savedAt, "dateTimeYear", { zone: props.zone, locale })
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
              : draft.over === null
                ? gt`Draft`
                : gt`Draft of changes`}
          </Badge>
          {studio?.savedBy !== null && studio?.savedBy !== undefined ? (
            <span>
              {savedAt === null
                ? gt`Last changed by ${{ name: studio.savedBy.name }}`
                : gt`Last changed by ${{ name: studio.savedBy.name }}, ${{ when: savedAt }}`}
            </span>
          ) : (
            <span>
              {draft.over === null
                ? gt`Nobody is using this yet.`
                : gt`Everyone still uses the live version while you test this.`}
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
                title: m(
                  draft.over === null
                    ? AVALON_DRAFT_DISCARD.title
                    : AVALON_DRAFT_DISCARD.titleChanges,
                ),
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

      {studio === null ? null : (
        <DraftChangesCard
          key={draft.rev}
          sinceLast={studio.sinceLast}
          // The card to publish it says all of these itself.
          sinceLive={draft.card === null ? studio.sinceLive : []}
        />
      )}

      {checking ? (
        <DraftCheckProgress progress={progress} />
      ) : problems.length > 0 ? (
        <DraftProblemsCard
          problems={problems}
          blocked={blocked}
          onCheck={props.onCheck}
          onFixOne={props.onFixOne}
          onFixAll={props.onFixAll}
        />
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
      ) : (
        <SpaceSurface className="flex flex-col gap-3 px-4 py-4 sm:px-5">
          <SpaceHeading
            title={
              passed
                ? gt`It passed its check`
                : again
                  ? gt`The check didn't finish`
                  : gt`Check it before it goes live`
            }
          />
          {passed ? null : (
            <p className="text-sm text-muted-foreground">
              {again
                ? gt`An unfinished check cannot publish a Space. Run the check again once ready.`
                : gt`We try every step, rule, role and worked example before anyone uses it. This can take a few minutes.`}
            </p>
          )}
          {again && report !== undefined && report.unchecked.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 ps-4 text-xs text-muted-foreground">
              {report.unchecked.map((line) => (
                <li key={line} className="wrap-anywhere">
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
          {props.problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{props.problem}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end">
            <Button size="sm" disabled={blocked} onClick={props.onCheck}>
              {passed ? gt`Read publish card` : again ? gt`Check again` : gt`Check it`}
            </Button>
          </div>
        </SpaceSurface>
      )}
    </div>
  );
}

/** What an owner reads before the tap: who can open it, or what people will notice. */
export function EnginePublish(props: {
  readonly card: AvalonEnginePublishCard;
  readonly busy: boolean;
  readonly online: boolean;
  readonly mayPublish?: boolean;
  readonly problem: string | null;
  readonly onConnect: () => void;
  readonly onPublish: (card: AvalonEnginePublishCard, why: string | undefined) => void;
}) {
  const { card } = props;
  const gt = useGT();
  const m = useMessages();
  const whyId = useId();
  const [why, setWhy] = useState("");
  const mayPublish = props.mayPublish ?? true;

  return (
    <SpaceSurface className="flex flex-col gap-4 px-4 py-4 sm:px-5" data-engine-publish>
      <SpaceHeading
        title={
          card.backTo !== undefined
            ? m(AVALON_ENGINE_PAGE_COPY.goBackToOf(card.backTo, card.name))
            : card.isNew
              ? gt`Publish ${{ name: card.name }}?`
              : gt`Update ${{ name: card.name }}?`
        }
      />

      <ul className="flex flex-col gap-1.5 text-sm text-foreground">
        {card.lines.map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>

      {card.itself.length === 0 ? null : (
        <div className="flex flex-col gap-1.5 text-sm">
          <h4 className="text-muted-foreground">{gt`What it does in your name`}</h4>
          <ul className="flex flex-col gap-1.5">
            {card.itself.map((line) => (
              <li key={line} className="wrap-anywhere">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}

      {card.connects.map((need) => (
        <NeedRow key={need.need} need={need} onConnect={props.onConnect} />
      ))}

      {card.isNew ? null : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={whyId} className="text-xs font-medium text-muted-foreground">
            {gt`Why this change (optional)`}
          </label>
          <Input
            id={whyId}
            size="sm"
            maxLength={200}
            value={why}
            disabled={props.busy || !mayPublish}
            onChange={(event) => setWhy(event.target.value)}
          />
        </div>
      )}

      {props.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{props.problem}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!props.online ? (
          <span className="text-xs text-muted-foreground">
            {m(AVALON_ENGINE_PAGE_COPY.needsAConnection)}
          </span>
        ) : !mayPublish ? (
          <span className="text-xs text-muted-foreground">
            {gt`Use a device where you signed in as an owner to publish.`}
          </span>
        ) : null}
        <Button
          size="sm"
          disabled={props.busy || !props.online || !mayPublish}
          aria-busy={props.busy}
          onClick={() => props.onPublish(card, why.trim() || undefined)}
        >
          {card.backTo !== undefined ? gt`Go back` : card.isNew ? gt`Publish` : gt`Update`}
        </Button>
      </div>
    </SpaceSurface>
  );
}
