import { useAvalonTaskControls } from "@t3tools/client-runtime/avalon/react/avalonTaskControls";
import { AVALON_TASK_STEER_MAX, type AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { Button } from "../../../components/ui/Button";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonClient } from "../state/avalonClient";
import { useAvalonWorkLink } from "../state/avalonWorkLink";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { memo } from "react";
import { Pressable, TextInput, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { AVALON_ONLY } from "../../../lib/avalonOnly";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { AvalonStatusChip } from "../components/AvalonStatusChip";
import {
  AVALON_OPEN_RECORD,
  avalonTaskCardWithoutThread,
  type AvalonTaskCardView,
  type AvalonTaskTone,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { avalonTaskSteps } from "@t3tools/client-runtime/avalon/avalonTaskSteps";
import { formatCompactRelativeElapsed } from "@t3tools/client-runtime/relative-time";
import { avalonLines, useAvalonTextGrows } from "../components/avalonTextGrows";

const STATUS_CHIP: Record<AvalonTaskTone, "success" | "warning" | "secondary"> = {
  active: "secondary",
  attention: "warning",
  done: "success",
  muted: "secondary",
};

const STATUS_MARK: Record<
  AvalonTaskCardView["status"],
  { readonly icon: AppSymbolName; readonly tint: string }
> = {
  working: { icon: "ellipsis.circle", tint: "accent-primary" },
  waiting: { icon: "clock", tint: "accent-icon-muted" },
  needs_decision: { icon: "exclamationmark.circle", tint: "accent-warning-foreground" },
  blocked: { icon: "exclamationmark.triangle", tint: "accent-warning-foreground" },
  done: { icon: "checkmark.circle.fill", tint: "accent-adaptive-emerald-700-300" },
  failed: { icon: "exclamationmark.triangle", tint: "accent-warning-foreground" },
  cancelled: { icon: "xmark.circle", tint: "accent-icon-muted" },
};

/** "Working · 12m": how long it has run, while it runs and its start is known. */
function AvalonTaskStatus(props: {
  readonly task: AvalonTaskCardView;
  readonly startedAt: string | undefined;
}) {
  const { task, startedAt } = props;
  const m = useMessages();
  const now = useNowMinuteMs(task.working);
  const ran = task.working && startedAt !== undefined ? now - Date.parse(startedAt) : Number.NaN;
  return (
    <View className="self-start">
      <AvalonStatusChip
        tone={STATUS_CHIP[task.tone]}
        label={
          ran >= 60_000
            ? `${task.statusLabel} · ${formatCompactRelativeElapsed(ran, m)}`
            : task.statusLabel
        }
      />
    </View>
  );
}

/** What the agent last said of its progress, with a bar only where those words hold a count. */
function AvalonTaskProgress(props: { readonly progress: string }) {
  const steps = avalonTaskSteps(props.progress);
  return (
    <>
      <Text textRole="footnote" className="text-foreground-secondary">
        {props.progress}
      </Text>
      {steps === null ? null : (
        <View
          className="flex-row gap-1"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {Array.from({ length: steps.of }, (_, part) => (
            <View
              key={part}
              className={cn(
                "h-1.5 flex-1 rounded-full",
                part < steps.done ? "bg-primary" : "bg-primary/20",
              )}
            />
          ))}
        </View>
      )}
    </>
  );
}

function AvalonTaskControls({
  environmentId,
  widgetId,
}: {
  readonly environmentId: EnvironmentId;
  readonly widgetId: AvalonWidgetId;
}) {
  const c = useAvalonTaskControls(
    avalonClient,
    appAtomRegistry,
    environmentId,
    widgetId,
    useMessages(),
  );
  if (!c.canCancel && !c.canSteer) return null;
  return (
    <>
      {c.mode === "steer" ? (
        <TextInput
          accessibilityLabel={c.hint}
          placeholder={c.hint}
          value={c.draft}
          className="min-h-11 rounded-xl border border-border px-3 py-2 text-foreground"
          multiline
          maxLength={AVALON_TASK_STEER_MAX}
          editable={!c.busy}
          onChangeText={c.setDraft}
        />
      ) : c.mode === "cancel" ? (
        <Text textRole="footnote" className="text-foreground">
          {c.question}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        {c.mode === null ? (
          <>
            {c.canSteer ? (
              <Button tone="outline" onPress={() => c.choose("steer")} label={c.steer} />
            ) : null}
            {c.canCancel ? (
              <Button tone="text" onPress={() => c.choose("cancel")} label={c.cancel} />
            ) : null}
          </>
        ) : (
          <>
            <Button
              tone="outline"
              disabled={c.busy}
              onPress={() => c.choose(null)}
              label={c.back}
            />
            <Button
              tone={c.mode === "cancel" ? "danger" : "primary"}
              disabled={!c.enabled}
              loading={c.busy}
              onPress={() => void c.submit()}
              label={c.mode === "cancel" ? c.confirm : c.send}
            />
          </>
        )}
      </View>
      {c.notice ? (
        <Text
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className="text-foreground-secondary"
        >
          {c.notice}
        </Text>
      ) : null}
    </>
  );
}

export function AvalonTaskDetails({
  task,
  environmentId,
  readOnly,
  progressShown = false,
}: {
  readonly task: AvalonTaskCardView;
  readonly environmentId: EnvironmentId;
  readonly readOnly: boolean;
  /** Its progress already stands under its title. */
  readonly progressShown?: boolean;
}) {
  const m = useMessages();
  const grows = useAvalonTextGrows();
  const open = useAvalonWorkLink();
  const key = task.workKey;
  return (
    <>
      {key === null ? null : (
        <View className="flex-row">
          <Chip
            wrap={grows}
            label={m(AVALON_OPEN_RECORD)}
            onPress={() => open("AvalonRecordLanding", { environmentId, orgId: task.orgId, key })}
          />
        </View>
      )}
      {progressShown || task.progress === null ? null : (
        <AvalonTaskProgress progress={task.progress} />
      )}
      {readOnly || task.controlId === null ? null : (
        <AvalonTaskControls
          key={task.controlId}
          environmentId={environmentId}
          widgetId={task.controlId}
        />
      )}
    </>
  );
}

/**
 * A delegated task; status updates in place. Tapping it opens the T3 thread doing the work, except
 * in an Avalon-only app, which has no thread screen: there the card says how the work went and its
 * pull requests are the way to look closer.
 */
export const AvalonTaskCard = memo(function AvalonTaskCard(props: {
  readonly task: AvalonTaskCardView;
  readonly environmentId: EnvironmentId;
  readonly readOnly: boolean;
  readonly startedAt?: string | undefined;
  /** The screen's safe link handler (`useOpenPullRequest`). */
  readonly onOpenLink: (url: string) => void;
}) {
  const task = AVALON_ONLY ? avalonTaskCardWithoutThread(props.task) : props.task;
  const openDetail = useOpenWorkspaceDetail();
  const grows = useAvalonTextGrows();
  const open = task.open;
  const openThread = open === null ? undefined : () => openDetail({ name: "Thread", params: open });
  const prActions = task.pullRequests.map((pr) => ({ name: pr.url, label: `Open ${pr.label}` }));

  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <Pressable
        accessible
        accessibilityRole={open === null ? undefined : "button"}
        accessibilityLabel={task.accessibilityLabel}
        accessibilityActions={prActions}
        onAccessibilityAction={(event) => {
          const pr = task.pullRequests.find((item) => item.url === event.nativeEvent.actionName);
          if (pr) props.onOpenLink(pr.url);
        }}
        onPress={openThread}
        className={cn("gap-2.5", open !== null && "active:opacity-80")}
      >
        <View className="flex-row items-start gap-2.5">
          <SymbolView
            name={STATUS_MARK[task.status].icon}
            size={22}
            tintColorClassName={STATUS_MARK[task.status].tint}
            type="monochrome"
          />
          <Text textRole="headline" className="min-w-0 flex-1 font-t3-bold text-foreground">
            {task.title}
          </Text>
        </View>
        {task.progress === null ? null : <AvalonTaskProgress progress={task.progress} />}
        <AvalonTaskStatus task={task} startedAt={props.startedAt} />
        {task.lines.map((line) =>
          line.role === "detail" ? (
            <Text
              key={line.role}
              textRole="footnote"
              numberOfLines={avalonLines(4, grows)}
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
        progressShown
      />
    </View>
  );
});
