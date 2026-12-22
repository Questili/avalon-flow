import type {
  KinEngineCheckProgress,
  KinEngineDraftView,
  KinEnginePublishCard,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { ShareBar } from "../space/values";

/** What a draft says about itself, above its own page of made-up records. */
export function EngineDraftFrame(props: {
  readonly draft: KinEngineDraftView;
  readonly progress: KinEngineCheckProgress | null;
  /** A check is under way, whoever started it. */
  readonly checking: boolean;
  readonly busy: boolean;
  readonly online: boolean;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  readonly onCheck: () => void;
  /** Hands the problems to whoever builds Spaces here; null when nobody can. */
  readonly onFix: (() => void) | null;
  readonly onOpenLive: () => void;
  readonly onPublish: (card: KinEnginePublishCard, answer: string | undefined) => void;
}) {
  const { draft, progress, checking } = props;
  const gt = useGT();
  const working = progress?._tag === "working" ? progress : null;
  const report = progress?._tag === "finished" ? progress.report : draft.report;
  const problems =
    report !== undefined && report.problems.length > 0 ? report.problems : draft.problems;
  const blocked = props.busy || !props.online;
  const passed = report?.result === "passed";
  const again = report?.result === "unfinished";
  if (draft.live === true)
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
  return (
    <div className="flex flex-col gap-3" data-engine-draft>
      <Alert variant="info">
        <AlertDescription>
          {draft.over === null
            ? gt`This is a draft. Nobody is using it yet, and any records you see are made up.`
            : gt`This is a draft. Any records you see are made up, and everyone still uses the live one.`}
        </AlertDescription>
      </Alert>
      {checking ? (
        <SpaceSurface className="flex flex-col gap-2.5 px-4 py-3.5 sm:px-5" role="status">
          <SpaceHeading title={gt`Checking it`} />
          <ShareBar share={working === null || working.of === 0 ? 0 : working.done / working.of} />
          <p className="line-clamp-2 text-sm text-muted-foreground">
            {working?.say ?? gt`Starting`}
          </p>
          <p className="text-xs text-muted-foreground">
            {gt`This can take a few minutes. You can leave, and it carries on.`}
          </p>
        </SpaceSurface>
      ) : problems.length > 0 ? (
        <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5 sm:px-5">
          <SpaceHeading title={gt`Fix these before it goes live`} count={problems.length} />
          <ul className="flex flex-col gap-3 text-sm">
            {problems.map((one) => (
              <li key={`${one.place}:${one.say}`} className="flex flex-col gap-1">
                <span className="text-foreground wrap-anywhere">{one.say}</span>
                {one.steps === undefined ? null : (
                  <ol className="list-decimal ps-5 text-xs text-muted-foreground">
                    {one.steps.map((step, at) => (
                      // oxlint-disable-next-line react/no-array-index-key -- the same step can come twice, and their order never changes
                      <li key={`${at}:${step}`} className="wrap-anywhere">
                        {step}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="outline" disabled={blocked} onClick={props.onCheck}>
              {gt`Check again`}
            </Button>
            {props.onFix === null ? null : (
              <Button size="sm" disabled={blocked} onClick={props.onFix}>
                {gt`Ask to have these fixed`}
              </Button>
            )}
          </div>
        </SpaceSurface>
      ) : draft.card !== null ? (
        <EnginePublish
          key={draft.card.checkId}
          card={draft.card}
          first={draft.over === null}
          busy={props.busy}
          online={props.online}
          problem={props.problem}
          onPublish={props.onPublish}
        />
      ) : (
        <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5 sm:px-5">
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
                ? gt`So this can't go live yet. Try it again.`
                : gt`We try everything people could do in it and look for mistakes. This can take a few minutes.`}
          </p>
          {props.problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{props.problem}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end">
            <Button size="sm" disabled={blocked} onClick={props.onCheck}>
              {passed ? gt`Read it` : again ? gt`Check again` : gt`Check it`}
            </Button>
          </div>
        </SpaceSurface>
      )}
    </div>
  );
}

/** What an owner reads before the tap: who can see it first, then what changes. */
export function EnginePublish(props: {
  readonly card: KinEnginePublishCard;
  readonly first: boolean;
  readonly busy: boolean;
  readonly online: boolean;
  readonly problem: string | null;
  readonly onPublish: (card: KinEnginePublishCard, answer: string | undefined) => void;
}) {
  const { card } = props;
  const gt = useGT();
  const asks = useId();
  const [answer, setAnswer] = useState<string | undefined>();
  const { part } = card;
  const last = part === undefined || part.at === part.of;
  const waits = card.question !== undefined && answer === undefined;
  return (
    <SpaceSurface className="flex flex-col gap-4 px-4 py-4 sm:px-5" data-engine-publish>
      <SpaceHeading
        title={card.name}
        aside={part === undefined ? null : gt`${part.at} of ${part.of}`}
      />
      <ul className="flex flex-col gap-1.5 text-sm text-foreground">
        {card.lines.map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>
      {card.question === undefined ? null : (
        <div className="flex flex-col gap-2">
          <p id={asks} className="text-sm font-medium text-foreground wrap-anywhere">
            {card.question.ask}
          </p>
          <RadioGroup
            aria-labelledby={asks}
            value={answer ?? ""}
            onValueChange={(value) => setAnswer(String(value))}
          >
            {card.question.answers.map((one) => (
              <label key={one} className="flex min-h-9 items-center gap-2.5 text-sm">
                <Radio value={one} />
                {one}
              </label>
            ))}
          </RadioGroup>
        </div>
      )}
      {props.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{props.problem}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {props.online && !waits ? null : (
          <span className="text-xs text-muted-foreground">
            {props.online ? gt`Answer the question first.` : gt`Needs a connection.`}
          </span>
        )}
        <Button
          size="sm"
          disabled={props.busy || waits || !props.online}
          aria-busy={props.busy}
          onClick={() => props.onPublish(card, answer)}
        >
          {!last
            ? gt`Next`
            : props.first
              ? gt`Start using ${card.name}`
              : gt`Put this version live`}
        </Button>
      </div>
    </SpaceSurface>
  );
}
