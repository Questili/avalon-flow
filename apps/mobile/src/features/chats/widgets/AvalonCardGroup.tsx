import { AvalonTaskDetails } from "./AvalonTaskCard";
import { useAtomValue } from "@effect/atom-react";
import { avalonCardFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "../components/AvalonFold";
import {
  avalonCardView,
  avalonTaskCardWithoutThread,
  type AvalonTaskTone,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  avalonChoiceAnswered,
  avalonChoicePhase,
  avalonChoiceCardView,
  avalonChoiceUndoneLine,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { avalonSentences } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonPersonId, AvalonWidget } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { memo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { environmentCatalog } from "../../../connection/catalog";
import { cn } from "../../../lib/cn";
import { useNowMinuteMs } from "../../../lib/clock";
import { AVALON_ONLY } from "../../../lib/avalonOnly";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useAvalonModelName } from "../state/useAvalonModelName";
import {
  avalonLines,
  useAvalonTextGrows,
  useAvalonTextStacks,
} from "../components/avalonTextGrows";

const TONE_CLASSES: Record<AvalonTaskTone, string> = {
  active: "text-foreground",
  attention: "text-warning-foreground",
  done: "text-foreground-secondary",
  muted: "text-foreground-muted",
};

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
  /** The screen's safe link handler (`useOpenPullRequest`). */
  readonly onOpenLink: (url: string) => void;
  readonly onLongPress?: () => void;
}) {
  return (
    <View className="gap-2 rounded-[20px] border border-border bg-card-alt p-4">
      {props.question === undefined ? (
        <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
          {props.tasks.length === 1 ? "Task" : "Tasks"}
        </Text>
      ) : (
        <AvalonGroupQuestion
          widget={props.question}
          viewerPersonId={props.viewerPersonId}
          {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
        />
      )}
      <View className={cn(props.question !== undefined && "border-t border-border")}>
        {props.tasks.map((widget, index) => (
          <AvalonTaskRow
            key={widget?.widgetId ?? index}
            widget={widget}
            readOnly={props.readOnly === true}
            environmentId={props.environmentId}
            index={index}
            flush={props.question === undefined}
            onOpenLink={props.onOpenLink}
            {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
          />
        ))}
      </View>
    </View>
  );
}

const AvalonGroupQuestion = memo(function AvalonGroupQuestion(props: {
  readonly widget: AvalonWidget;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly onLongPress?: () => void;
}) {
  const nowMs = useNowMinuteMs();
  const [expanded, setExpanded] = useState(false);
  const choice = avalonChoiceCardView(props.widget);
  if (choice === null) return null;
  const answered = avalonChoiceAnswered(choice, props.viewerPersonId, null);
  const cardFold = avalonCardFold(answered === null && avalonChoicePhase(choice, nowMs) === "open");
  const undone = avalonChoiceUndoneLine(choice, props.viewerPersonId);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={avalonSentences([choice.question, answered?.text ?? null, undone])}
      onPress={() => setExpanded((open) => !open)}
      {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
      className="gap-1.5 pb-2 active:opacity-80"
    >
      {expanded && choice.askedBy !== null ? (
        <Text textRole="footnote" className="text-foreground-secondary">
          {choice.askedBy}
        </Text>
      ) : null}
      <Text className="text-foreground" numberOfLines={expanded ? undefined : 3}>
        {choice.question}
      </Text>
      {expanded && choice.detail !== null ? (
        <AvalonFoldText text={choice.detail} fold={cardFold}>
          {(shown) => (
            <Text textRole="footnote" className="text-foreground-secondary">
              {shown}
            </Text>
          )}
        </AvalonFoldText>
      ) : null}
      {answered?.text == null ? null : (
        <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
          {answered.text}
        </Text>
      )}
      {undone === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {undone}
        </Text>
      )}
    </Pressable>
  );
});

// Memoized on its widget, so a task changing state redraws only its own row.
const AvalonTaskRow = memo(function AvalonTaskRow(props: {
  readonly widget: AvalonWidget | undefined;
  readonly readOnly: boolean;
  readonly environmentId: EnvironmentId;
  readonly index: number;
  /** No rule above the group: its first row starts at the card's top. */
  readonly flush: boolean;
  readonly onOpenLink: (url: string) => void;
  readonly onLongPress?: () => void;
}) {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const modelName = useAvalonModelName(props.environmentId);
  const openDetail = useOpenWorkspaceDetail();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const view = avalonCardView(
    props.widget,
    props.environmentId,
    (environmentId) => !catalog.isReady || catalog.entries.has(environmentId),
    null,
    undefined,
    modelName,
  );
  if (view.kind !== "task") return null;
  // As the single task card: an Avalon-only app has no thread screen to open.
  const task = AVALON_ONLY ? avalonTaskCardWithoutThread(view.task) : view.task;
  const open = task.open;
  return (
    <View
      className={cn(
        "gap-2 py-2",
        props.index > 0 && "border-t border-border",
        props.index === 0 && props.flush && "pt-0",
      )}
    >
      <Pressable
        accessible
        accessibilityRole={open === null ? undefined : "button"}
        accessibilityLabel={task.accessibilityLabel}
        accessibilityActions={task.pullRequests.map((pr) => ({
          name: pr.url,
          label: `Open ${pr.label}`,
        }))}
        onAccessibilityAction={(event) => {
          const pr = task.pullRequests.find((item) => item.url === event.nativeEvent.actionName);
          if (pr) props.onOpenLink(pr.url);
        }}
        onPress={open === null ? undefined : () => openDetail({ name: "Thread", params: open })}
        {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
        className={cn("gap-1", open !== null && "active:opacity-80")}
      >
        <View className={stacks ? "gap-0.5" : "flex-row items-baseline gap-3"}>
          <Text
            className={cn("text-foreground", !stacks && "flex-1")}
            numberOfLines={avalonLines(2, grows)}
          >
            {task.title}
          </Text>
          <Text textRole="footnote" className={cn("font-t3-medium", TONE_CLASSES[task.tone])}>
            {task.statusLabel}
          </Text>
        </View>
        {task.lines.map((line) =>
          line.role === "detail" ? (
            <Text
              key={line.role}
              textRole="footnote"
              // What went wrong and when to try again is read whole; other details stay short.
              numberOfLines={task.tone === "attention" ? undefined : avalonLines(2, grows)}
              className="text-foreground-secondary"
            >
              {line.text}
            </Text>
          ) : (
            <Text
              key={line.role}
              textRole="caption"
              numberOfLines={avalonLines(4, grows)}
              className="text-foreground-muted"
            >
              {line.text}
            </Text>
          ),
        )}
        {task.unknownEnvironment ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_DEVICE_COPY.unknownEnvironment("phone")}
          </Text>
        ) : null}
        {task.pullRequests.length === 0 && task.model === null ? null : (
          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-5.5">
            {task.pullRequests.map((pr) => (
              <Chip
                key={pr.url}
                size="small"
                icon={PullRequestGlyph.pullRequest}
                label={pr.label}
                accessibilityLabel={`Open ${pr.label}`}
                onPress={() => props.onOpenLink(pr.url)}
              />
            ))}
            {task.model === null ? null : (
              <Text
                textRole="caption"
                numberOfLines={avalonLines(1, grows)}
                className="text-foreground-muted"
              >
                {task.model}
              </Text>
            )}
          </View>
        )}
      </Pressable>
      <AvalonTaskDetails
        task={task}
        environmentId={props.environmentId}
        readOnly={props.readOnly}
      />
    </View>
  );
});
