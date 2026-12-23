import {
  formatAvalonWhen,
  type AvalonEngineCheckProgress,
  type AvalonEngineDraftStudio,
  type AvalonEngineDraftView,
  type AvalonEnginePublishCard,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { CheckCircle2Icon, EyeIcon, MessageSquareIcon, RefreshCwIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { EngineIcon } from "./engineIcon";
import { DraftCan } from "./build/DraftCan";
import { DraftChangesCard } from "./build/DraftChangesCard";
import { DraftCheckProgress } from "./build/DraftCheckProgress";
import { DraftProblemsCard } from "./build/DraftProblemsCard";
import { isAnswerMismatch, type AvalonEngineProblem } from "./build/draftCopy";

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
  /** True when joining a check started by someone else. */
  readonly joinedCheck: boolean;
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
  /** Hands a worked-example disagreement to the Chief of staff. */
  readonly onClarifyAnswer: ((question: string, chosen: string | undefined) => void) | null;
  readonly onOpenLive: () => void;
  /** Opens Connections, for an app this Space needs. */
  readonly onConnect: () => void;
  readonly onPublish: (
    card: AvalonEnginePublishCard,
    answer: string | undefined,
    why: string | undefined,
  ) => void;
}) {
  const { draft, studio, viewers, progress, checking } = props;
  const gt = useGT();
  const locale = useLocale();
  const report = progress?._tag === "finished" ? progress.report : draft.report;
  const problems =
    report !== undefined && report.problems.length > 0 ? report.problems : draft.problems;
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
        <AlertTitle>{gt`This is live`}</AlertTitle>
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
        {viewers.length > 0 ? (
          <Badge size="sm" variant="outline" data-engine-draft-viewers>
            <EyeIcon aria-hidden />
            {viewers.length === 1 && viewers[0] !== undefined
              ? gt`${{ name: viewers[0].name }} is also looking`
              : gt`${{ count: viewers.length }} others are also looking`}
          </Badge>
        ) : null}
      </div>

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

      {studio !== null && (studio.sinceLast.length > 0 || studio.sinceLive.length > 0) ? (
        <DraftChangesCard
          key={draft.rev}
          isNew={draft.over === null}
          sinceLast={studio.sinceLast}
          sinceLive={studio.sinceLive}
          defaultOpen={props.updatedNotice !== null || studio.sinceLast.length > 0}
        />
      ) : null}

      {checking ? (
        <DraftCheckProgress progress={progress} joined={props.joinedCheck} />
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
          first={draft.over === null}
          busy={props.busy}
          online={props.online}
          mayPublish={props.mayPublish}
          statesChecked={report?.states}
          problem={props.problem}
          onClarifyAnswer={props.onClarifyAnswer}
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
          <p className="text-sm text-muted-foreground">
            {passed
              ? gt`Read who will see it and what it does, then put it live.`
              : again
                ? gt`An unfinished check cannot publish a Space. Run the check again once ready.`
                : gt`We try every step, rule, role and worked example before anyone uses it. This can take a few minutes.`}
          </p>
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

/** What an owner reads before the tap: who can see it first, then what changes. */
export function EnginePublish(props: {
  readonly card: AvalonEnginePublishCard;
  readonly first: boolean;
  readonly busy: boolean;
  readonly online: boolean;
  readonly mayPublish?: boolean;
  readonly statesChecked?: number | undefined;
  readonly problem: string | null;
  readonly onClarifyAnswer?:
    | ((question: string, chosen: string | undefined) => void)
    | null
    | undefined;
  readonly onConnect: () => void;
  readonly onPublish: (
    card: AvalonEnginePublishCard,
    answer: string | undefined,
    why: string | undefined,
  ) => void;
}) {
  const { card } = props;
  const gt = useGT();
  const locale = useLocale();
  const asks = useId();
  const whyId = useId();
  const [answer, setAnswer] = useState<string | undefined>();
  const [why, setWhy] = useState("");
  const { part } = card;
  const last = part === undefined || part.at === part.of;
  const waits = card.question !== undefined && answer === undefined;
  const mayPublish = props.mayPublish ?? true;
  const mismatch = isAnswerMismatch(props.problem);

  return (
    <SpaceSurface className="flex flex-col gap-4 px-4 py-4 sm:px-5" data-engine-publish>
      <div className="flex flex-col gap-1">
        <SpaceHeading
          title={
            <span className="inline-flex items-center gap-2">
              <CheckCircle2Icon className="size-4 shrink-0 text-success-foreground" aria-hidden />
              <span>{card.name}</span>
            </span>
          }
          aside={
            part === undefined
              ? gt`Ready to publish`
              : gt`Step ${{ at: part.at }} of ${{ of: part.of }}`
          }
        />
        {part !== undefined && part.at < part.of ? (
          <p className="text-xs text-muted-foreground">
            {gt`Review this part first, then continue to confirm and put it live.`}
          </p>
        ) : null}
      </div>

      <ul className="flex flex-col gap-1.5 text-sm text-foreground">
        {card.lines.map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>

      {card.question === undefined ? null : (
        <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-foreground/[0.025] p-3">
          <p id={asks} className="text-sm font-medium text-foreground wrap-anywhere">
            {card.question.ask}
          </p>
          <RadioGroup
            aria-labelledby={asks}
            value={answer ?? ""}
            onValueChange={(value) => setAnswer(String(value))}
          >
            {card.question.answers.map((one) => (
              <label key={one} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
                <Radio value={one} />
                <span>{one}</span>
              </label>
            ))}
          </RadioGroup>
        </div>
      )}

      {card.can === undefined ? null : <DraftCan can={card.can} onConnect={props.onConnect} />}

      {!props.first && last ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={whyId} className="text-xs font-medium text-muted-foreground">
            {gt`Note for version history (optional)`}
          </label>
          <Input
            id={whyId}
            size="sm"
            maxLength={200}
            value={why}
            disabled={props.busy || !mayPublish}
            placeholder={gt`Why are you making this change?`}
            onChange={(event) => setWhy(event.target.value)}
          />
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        {props.statesChecked !== undefined && props.statesChecked > 0
          ? gt`Tried in ${{ count: props.statesChecked.toLocaleString(locale) }} situations, with amounts and days right at your rules' limits.`
          : gt`Tried with amounts and days right at your rules' limits.`}
      </p>

      {props.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{props.problem}</AlertDescription>
          {mismatch && card.question !== undefined && props.onClarifyAnswer ? (
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                onClick={() => props.onClarifyAnswer?.(card.question!.ask, answer)}
              >
                <MessageSquareIcon />
                {gt`Tell Chief of staff`}
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!props.online ? (
          <span className="text-xs text-muted-foreground">{gt`Needs a connection.`}</span>
        ) : !mayPublish ? (
          <span className="text-xs text-muted-foreground">
            {gt`Use a device where you signed in as an owner to publish.`}
          </span>
        ) : waits ? (
          <span className="text-xs text-muted-foreground">{gt`Answer the question first.`}</span>
        ) : null}
        <Button
          size="sm"
          disabled={props.busy || waits || !props.online || !mayPublish}
          aria-busy={props.busy}
          onClick={() => props.onPublish(card, answer, why.trim() || undefined)}
        >
          {!last
            ? gt`Continue to step ${{ next: (part?.at ?? 1) + 1 }}`
            : props.first
              ? gt`Start using ${{ name: card.name }}`
              : gt`Put this version live`}
        </Button>
      </div>
    </SpaceSurface>
  );
}
