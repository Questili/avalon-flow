import type {
  KinEngineCheckProgress,
  KinEngineDraftView,
  KinEnginePublishCard,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { ShareBar } from "../space/values";

/** What a draft says about itself, above its own page of made-up records. */
export function EngineDraftFrame(props: {
  readonly draft: KinEngineDraftView;
  readonly progress: KinEngineCheckProgress | null;
  readonly busy: boolean;
  readonly online: boolean;
  /** Why the last try didn't go through. */
  readonly problem: string | null;
  readonly onCheck: () => void;
  readonly onPublish: (card: KinEnginePublishCard, answer: string | undefined) => void;
}) {
  const { draft, progress } = props;
  const gt = useGT();
  const working = progress?._tag === "working" ? progress : null;
  const report = progress?._tag === "finished" ? progress.report : null;
  const problems = report !== null && report.problems.length > 0 ? report.problems : draft.problems;
  return (
    <div className="flex flex-col gap-3" data-engine-draft>
      <Alert variant="warning">
        <AlertDescription role="status">
          {draft.over === null
            ? gt`Draft. Try anything, nothing here is real.`
            : gt`Draft. Try anything, nothing here is real. Everyone still uses the live one.`}
        </AlertDescription>
      </Alert>
      {working === null ? null : (
        <SpaceSurface className="flex flex-col gap-2 px-4 py-3" role="status">
          <span className="text-sm text-foreground">{working.say}</span>
          <ShareBar share={working.of === 0 ? 0 : working.done / working.of} />
        </SpaceSurface>
      )}
      {working !== null || problems.length === 0 ? null : (
        <SpaceSurface className="flex flex-col gap-2 px-4 py-3.5">
          <SpaceHeading title={gt`Fix these before it goes live`} count={problems.length} />
          <ul className="flex flex-col gap-3 text-sm">
            {problems.map((one) => (
              <li key={`${one.place}:${one.say}`} className="flex flex-col gap-1">
                <span className="text-foreground wrap-anywhere">{one.say}</span>
                {one.steps === undefined ? null : (
                  <ol className="list-decimal ps-5 text-xs text-muted-foreground">
                    {one.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        </SpaceSurface>
      )}
      {report?.result === "unfinished" ? (
        <Alert variant="info">
          <AlertDescription role="status">
            {gt`The check ran out of time, so this can't go live yet. Try it again.`}
          </AlertDescription>
        </Alert>
      ) : null}
      {working !== null ? null : draft.card !== null && problems.length === 0 ? (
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
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            disabled={props.busy || !props.online}
            onClick={props.onCheck}
          >
            {gt`Check it`}
          </Button>
        </div>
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
  const waits = card.question !== undefined && answer === undefined;
  return (
    <SpaceSurface className="flex flex-col gap-4 px-4 py-4 sm:px-5" data-engine-publish>
      <SpaceHeading title={card.name} />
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
          <AlertDescription role="alert">{props.problem}</AlertDescription>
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
          {props.first ? gt`Start using ${card.name}` : gt`Put this version live`}
        </Button>
      </div>
    </SpaceSurface>
  );
}
