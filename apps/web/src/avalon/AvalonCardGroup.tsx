import { useAtomValue } from "@effect/atom-react";
import { avalonCardFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "./AvalonFold";
import {
  avalonCardView,
  avalonTaskCardWithoutThread,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  avalonChoiceAnswered,
  avalonChoicePhase,
  avalonChoiceCardView,
  avalonChoiceUndoneLine,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import type { AvalonPersonId, AvalonWidget } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { memo, useState } from "react";

import { Button } from "../components/ui/button";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { environmentCatalog } from "../connection/catalog";
import { cn } from "../lib/utils";
import { CardFrame, AvalonTaskDetails, TONE_CLASSES } from "./AvalonCards";
import { useAvalonModelName } from "./useAvalonModelName";
import { useNowMinuteMs } from "./useAvalonClock";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

/**
 * Cards that read as one (`avalonGroupCardRows`): an answered question with the tasks its answer
 * started, or tasks posted together, one compact row per task.
 */
export function AvalonCardGroup(props: {
  readonly question: AvalonWidget | undefined;
  readonly readOnly?: boolean;
  readonly tasks: ReadonlyArray<AvalonWidget | undefined>;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
}) {
  const rows = (
    <ul className="flex flex-col divide-y divide-border">
      {props.tasks.map((widget, index) => (
        <AvalonTaskRow
          key={widget?.widgetId ?? index}
          widget={widget}
          readOnly={props.readOnly === true}
          environmentId={props.environmentId}
        />
      ))}
    </ul>
  );
  if (props.question === undefined)
    return <CardFrame eyebrow={props.tasks.length === 1 ? "Task" : "Tasks"}>{rows}</CardFrame>;
  return (
    <CardFrame>
      <AvalonGroupQuestion widget={props.question} viewerPersonId={props.viewerPersonId} />
      <div className="border-t border-border pt-1">{rows}</div>
    </CardFrame>
  );
}

const AvalonGroupQuestion = memo(function AvalonGroupQuestion(props: {
  readonly widget: AvalonWidget;
  readonly viewerPersonId: AvalonPersonId | null;
}) {
  const nowMs = useNowMinuteMs();
  const [expanded, setExpanded] = useState(false);
  const choice = avalonChoiceCardView(props.widget);
  if (choice === null) return null;
  const answered = avalonChoiceAnswered(choice, props.viewerPersonId, null);
  const cardFold = avalonCardFold(answered === null && avalonChoicePhase(choice, nowMs) === "open");
  const undone = avalonChoiceUndoneLine(choice, props.viewerPersonId);
  return (
    <>
      {expanded && choice.askedBy !== null ? (
        <p className="text-xs text-muted-foreground">{choice.askedBy}</p>
      ) : null}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className={cn("text-left text-foreground", !expanded && "line-clamp-3")}
      >
        {choice.question}
      </button>
      {expanded && choice.detail !== null ? (
        <AvalonFoldText text={choice.detail} fold={cardFold}>
          {(shown) => <p className="whitespace-pre-line text-xs text-muted-foreground">{shown}</p>}
        </AvalonFoldText>
      ) : null}
      {answered?.text == null ? null : (
        <p className="text-xs font-medium text-muted-foreground">{answered.text}</p>
      )}
      {undone === null ? null : <p className="text-xs text-muted-foreground">{undone}</p>}
    </>
  );
});

// Memoized on its widget, so a task changing state redraws only its own row.
const AvalonTaskRow = memo(function AvalonTaskRow(props: {
  readonly widget: AvalonWidget | undefined;
  readonly readOnly: boolean;
  readonly environmentId: EnvironmentId;
}) {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const modelName = useAvalonModelName(props.environmentId);
  const view = avalonCardView(
    props.widget,
    props.environmentId,
    (environmentId) => !catalog.isReady || catalog.entries.has(environmentId),
    null,
    undefined,
    modelName,
  );
  if (view.kind !== "task") return null;
  const task = AVALON_WEB_ONLY ? avalonTaskCardWithoutThread(view.task) : view.task;
  return (
    <li aria-label={task.accessibilityLabel} className="flex flex-col gap-1 py-2 last:pb-0">
      <div className="flex items-baseline gap-3">
        {task.open === null ? (
          <p className="min-w-0 flex-1 text-foreground">{task.title}</p>
        ) : (
          <Link
            to="/$environmentId/$threadId"
            params={{ environmentId: task.open.environmentId, threadId: task.open.threadId }}
            className="min-w-0 flex-1 text-foreground underline-offset-2 hover:underline"
          >
            {task.title}
          </Link>
        )}
        <span className={cn("shrink-0 text-xs font-medium", TONE_CLASSES[task.tone])}>
          {task.statusLabel}
        </span>
      </div>
      <AvalonTaskDetails
        task={task}
        environmentId={props.environmentId}
        readOnly={props.readOnly}
      />
      {task.lines.map((line) =>
        line.role === "detail" ? (
          <p key={line.role} className="line-clamp-2 text-xs text-muted-foreground">
            {line.text}
          </p>
        ) : (
          <p key={line.role} className="line-clamp-4 text-2xs text-muted-foreground">
            {line.text}
          </p>
        ),
      )}
      {task.unknownEnvironment ? (
        <p className="text-xs text-muted-foreground">
          {AVALON_DEVICE_COPY.unknownEnvironment("browser")}
        </p>
      ) : null}
      {task.pullRequests.length === 0 && task.model === null ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {task.pullRequests.map((pr) => (
            <Button
              key={pr.url}
              size="xs"
              variant="outline"
              render={<a href={pr.url} target="_blank" rel="noreferrer noopener" />}
            >
              <PullRequestGlyph.pullRequest />
              {pr.label}
            </Button>
          ))}
          {task.model === null ? null : (
            <span className="truncate text-xs text-muted-foreground">{task.model}</span>
          )}
        </div>
      )}
    </li>
  );
});
