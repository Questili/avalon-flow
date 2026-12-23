import { useAvalonTaskControls } from "@t3tools/client-runtime/avalon/react/avalonTaskControls";
import { AVALON_TASK_STEER_MAX, type EnvironmentId, type AvalonWidgetId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { Button } from "../../../components/ui/Button";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonClient } from "../state/avalonClient";
import { useAvalonWorkLink } from "../state/avalonWorkLink";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { memo } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { cn } from "../../../lib/cn";
import { AVALON_ONLY } from "../../../lib/avalonOnly";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import {
  AVALON_OPEN_RECORD,
  avalonTaskCardWithoutThread,
  type AvalonTaskCardView,
  type AvalonTaskTone,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";

const TONE_CLASSES: Record<AvalonTaskTone, string> = {
  active: "text-foreground",
  attention: "text-warning-foreground",
  done: "text-foreground-secondary",
  muted: "text-foreground-muted",
};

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
}: {
  readonly task: AvalonTaskCardView;
  readonly environmentId: EnvironmentId;
  readonly readOnly: boolean;
}) {
  const m = useMessages();
  const open = useAvalonWorkLink();
  const key = task.workKey;
  return (
    <>
      {key === null ? null : (
        <View className="flex-row">
          <Chip
            label={m(AVALON_OPEN_RECORD)}
            onPress={() => open("AvalonRecordLanding", { environmentId, orgId: task.orgId, key })}
          />
        </View>
      )}
      {task.progress === null ? null : (
        <Text textRole="footnote" className="text-foreground-secondary">
          {task.progress}
        </Text>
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
  /** The screen's safe link handler (`useOpenPullRequest`). */
  readonly onOpenLink: (url: string) => void;
}) {
  const task = AVALON_ONLY ? avalonTaskCardWithoutThread(props.task) : props.task;
  const openDetail = useOpenWorkspaceDetail();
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
        <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
          Task
        </Text>
        <Text textRole="headline" className="font-t3-bold text-foreground">
          {task.title}
        </Text>
        <Text textRole="footnote" className={cn("font-t3-medium", TONE_CLASSES[task.tone])}>
          {task.statusLabel}
        </Text>
        {task.working ? (
          // Static on purpose: a bar that animates for the whole task would repaint for minutes.
          <View className="h-1 overflow-hidden rounded-full bg-primary/20">
            <View className="h-1 w-1/3 rounded-full bg-primary/60" />
          </View>
        ) : null}
        {task.lines.map((line) =>
          line.role === "detail" ? (
            <Text
              key={line.role}
              textRole="footnote"
              numberOfLines={4}
              className="text-foreground-secondary"
            >
              {line.text}
            </Text>
          ) : (
            <Text
              key={line.role}
              textRole="caption"
              numberOfLines={4}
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
              <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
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
