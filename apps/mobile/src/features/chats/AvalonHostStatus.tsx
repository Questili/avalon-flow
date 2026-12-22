import type { AvalonComputerNotice } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostFailed } from "@t3tools/client-runtime/avalon/avalonHostCare";
import {
  AVALON_HOST_STATUS_COPY as COPY,
  avalonHostStatusControlLabel,
  avalonComputerNotices,
  avalonHostStatusFailure,
  avalonHostStatusView,
  avalonRestartHandledLine,
  type AvalonHostStatusAbilities,
  type AvalonHostStatusControl,
  type AvalonHostStatusRowView,
} from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient, refreshAvalonHost } from "./state/avalonClient";
import { useAvalonHostAt } from "./state/useAvalonHost";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** One of the screen's own taps, shared so the Status row and its section run the same one. */
export interface AvalonHostScreenTap {
  readonly busy: boolean;
  readonly line: string | null;
  readonly failed: boolean;
  readonly go: () => void;
}

type ScreenControl = Extract<AvalonHostStatusControl, "free_space" | "back_up" | "retry">;
type Done = { readonly line: string; readonly failed: boolean } | null;

/** Avalon's computer › Status on the phone: the same rows, order and taps as on web. */
export function AvalonHostStatus(props: {
  readonly target: AvalonWorkTarget;
  readonly notices?: ReadonlyArray<AvalonComputerNotice>;
  readonly can: AvalonHostStatusAbilities | null;
  readonly taps: Readonly<Record<ScreenControl, AvalonHostScreenTap>> | null;
}) {
  const { environmentId, orgId } = props.target;
  const m = useMessages();
  const navigation = useNavigation();
  const result = useAtomValue(avalonClient.hostStatusList({ environmentId, input: { orgId } }));
  const host = useAvalonHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const now = useNowMinuteMs();
  // A teammate handed the company reads this too: marking handled and the phone's Connections
  // page are owner level, and Agents opens only with the agents handover.
  const ownerLevel = useAtomValue(avalonClient.hostRestartHandled.permissionAtom(environmentId));
  const canOpenAgents = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));
  const handled = useAtomCommand(avalonClient.hostRestartHandled, { reportFailure: false });
  const [opened, setOpened] = useState<string | null>(null);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [marking, setMarking] = useState(false);
  const [done, setDone] = useState<Done>(null);
  const refresh = () => refreshAvalonHost(environmentId, orgId);

  const markHandled = async (episode: string) => {
    if (marking) return;
    setMarking(true);
    setDone(null);
    const answer = await handled({ environmentId, input: { orgId, episode } });
    setMarking(false);
    refresh();
    setDone(
      AsyncResult.isSuccess(answer)
        ? { line: avalonRestartHandledLine(answer.value, m), failed: false }
        : {
            line: avalonHostFailed(
              AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
            ),
            failed: true,
          },
    );
  };

  const control = (row: AvalonHostStatusRowView) => {
    switch (row.control) {
      case null:
        return null;
      case "open_connections":
        return !ownerLevel ? null : (
          <Button
            size="compact"
            tone="outline"
            label={avalonHostStatusControlLabel(row.control, m)}
            onPress={() => navigation.navigate("AvalonConnections", { environmentId, orgId })}
          />
        );
      case "mark_handled": {
        const episode = row.episode;
        return !ownerLevel || episode === null ? null : (
          <Button
            size="compact"
            tone="outline"
            label={m(COPY.markHandled)}
            loading={marking}
            onPress={() => void markHandled(episode)}
          />
        );
      }
      default: {
        const tap = props.taps?.[row.control];
        return tap === undefined ? null : (
          <Button
            size="compact"
            tone="outline"
            label={avalonHostStatusControlLabel(row.control, m)}
            loading={tap.busy}
            onPress={tap.go}
          />
        );
      }
    }
  };
  const lineFor = (row: AvalonHostStatusRowView): Done => {
    if (
      row.control === null ||
      row.control === "open_connections" ||
      row.control === "mark_handled"
    )
      return null;
    const tap = props.taps?.[row.control];
    return tap?.line == null ? null : { line: tap.line, failed: tap.failed };
  };

  const rows = Option.getOrNull(AsyncResult.value(result));
  const body = (() => {
    if (rows === null) {
      if (!AsyncResult.isFailure(result)) return <Quiet text={m(COPY.loading)} />;
      const failure = avalonHostStatusFailure(squashAtomCommandFailure(result), m);
      return (
        <View className="gap-3 px-4 py-3">
          <Text
            textRole="body"
            accessibilityRole={failure.refused ? undefined : "alert"}
            className="text-foreground"
          >
            {failure.text}
          </Text>
          {failure.retry ? (
            <Button size="compact" tone="outline" label={m(AVALON_RETRY)} onPress={refresh} />
          ) : null}
        </View>
      );
    }
    const view = avalonHostStatusView(rows, now, props.can, m);
    if (view.allFine !== null)
      return (
        <View className="gap-1 px-4 py-3" accessibilityLiveRegion="polite">
          <Text textRole="body" className="text-foreground">
            {view.allFine}
          </Text>
          {view.lastRestart === null ? null : (
            <Text className="text-sm text-foreground-muted">{view.lastRestart}</Text>
          )}
        </View>
      );
    if (view.rows.length === 0) return <Quiet text={m(COPY.empty)} />;
    const actionable = view.rows.filter(
      (row) =>
        row.state !== "ok" || row.control !== null || row.action !== null || lineFor(row) !== null,
    );
    const fold = actionable.length > 0 && actionable.length < view.rows.length;
    return (
      <>
        {(fold && !expanded ? actionable : view.rows).map((row, index) => (
          <View
            key={row.area}
            className={cn("gap-1 px-4 py-3", index > 0 && "border-t border-border-subtle")}
          >
            <View accessible accessibilityLabel={row.accessibilityLabel} className="gap-1.5">
              <View className="flex-row items-baseline justify-between gap-2">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {row.title}
                </Text>
                <View className="flex-row shrink-0 items-baseline gap-1">
                  <Text
                    textRole="caption"
                    className={cn(
                      row.state === "failing"
                        ? "font-t3-medium text-danger-foreground"
                        : row.state === "needs_attention"
                          ? "font-t3-medium text-warning-foreground"
                          : "text-foreground-muted",
                    )}
                  >
                    {row.stateLabel}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {`· ${row.when}`}
                  </Text>
                </View>
              </View>
              <Text
                textRole="body"
                className={row.state === "ok" ? "text-foreground-muted" : "text-foreground"}
              >
                {row.sentence}
              </Text>
              {row.action === null ? null : (
                <Text className="text-sm text-foreground-muted">{row.action}</Text>
              )}
              {row.control === "mark_handled" && ownerLevel ? (
                <Text className="text-sm text-foreground-muted">{m(COPY.markHandledHint)}</Text>
              ) : null}
            </View>
            {lineFor(row) === null ? null : <DoneLine done={lineFor(row)!} />}
            {row.control === null ? null : <View className="pt-2">{control(row)}</View>}
          </View>
        ))}
        {fold ? (
          <View className="border-t border-border-subtle">
            <ListActionRow
              label={expanded ? m(msg("Show less")) : m(msg("Show more"))}
              onPress={() => setExpanded(!expanded)}
            />
          </View>
        ) : null}
      </>
    );
  })();

  const notices = avalonComputerNotices(props.notices ?? [], rows, now, props.can, m);
  return (
    <>
      <ListSection title={m(COPY.title)}>
        {connected || rows === null ? null : <Quiet text={m(COPY.reconnecting)} />}
        {body}
        {done === null ? null : (
          <View className="px-4 pb-3">
            <DoneLine done={done} />
          </View>
        )}
      </ListSection>
      {notices.length === 0 ? null : (
        <ListSection>
          <ListActionRow
            label={m(COPY.notices)}
            detail={String(notices.length)}
            icon={noticesOpen ? "chevron.down" : "chevron.right"}
            onPress={() => setNoticesOpen((open) => !open)}
          />
          {!noticesOpen
            ? null
            : notices.map((notice) => (
                <View key={notice.id} className="border-t border-border-subtle">
                  <ListActionRow
                    label={notice.title}
                    description={notice.when}
                    icon={opened === notice.id ? "chevron.down" : "chevron.right"}
                    onPress={() => setOpened(opened === notice.id ? null : notice.id)}
                  />
                  {opened !== notice.id ? null : (
                    <View className="gap-2 px-4 pb-4">
                      <Text textRole="body" className="text-foreground">
                        {notice.body}
                      </Text>
                      <Text className="font-t3-medium text-foreground">{notice.status}</Text>
                      {notice.action === null ? null : <Quiet text={notice.action} />}
                      {notice.openAgents ? (
                        canOpenAgents ? (
                          <Button
                            size="compact"
                            tone="outline"
                            label={m(COPY.openAgents)}
                            onPress={() => navigation.navigate("AvalonAgents", props.target)}
                          />
                        ) : null
                      ) : notice.active === undefined ? null : (
                        control(notice.active)
                      )}
                    </View>
                  )}
                </View>
              ))}
        </ListSection>
      )}
    </>
  );
}

function Quiet(props: { readonly text: string }) {
  return (
    <View className="px-4 py-3">
      <Text className="text-sm text-foreground-muted">{props.text}</Text>
    </View>
  );
}

function DoneLine(props: { readonly done: NonNullable<Done> }) {
  return (
    <Text
      textRole="caption"
      accessibilityRole={props.done.failed ? "alert" : undefined}
      accessibilityLiveRegion="polite"
      className={
        props.done.failed ? "font-t3-medium text-danger-foreground" : "text-foreground-muted"
      }
    >
      {props.done.line}
    </Text>
  );
}
