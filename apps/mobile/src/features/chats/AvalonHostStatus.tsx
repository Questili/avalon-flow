import type { AvalonComputerNotice } from "@t3tools/contracts/avalonHostCare";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonHostFailed,
  type AvalonHostPageView,
  type AvalonHostSpaceView,
} from "@t3tools/client-runtime/avalon/avalonHostCare";
import {
  avalonHostTiles,
  type AvalonHostTile,
} from "@t3tools/client-runtime/avalon/avalonHostTiles";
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonDot, type AvalonDotTone } from "./components/AvalonMarks";
import { avalonClient, refreshAvalonHost } from "./state/avalonClient";
import { useAvalonHostAt } from "./state/useAvalonHost";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./components/avalonTextGrows";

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
  /** What a trouble's card on the screen already offers, so its row here says it without a button. */
  readonly offered?: ReadonlySet<AvalonHostStatusControl>;
  /** The screen's own read of the disk, which its Space section draws. */
  readonly space?: AvalonHostSpaceView | null;
  readonly rates?: AvalonHostPageView["rates"];
  readonly taps: Readonly<Record<ScreenControl, AvalonHostScreenTap>> | null;
}) {
  const { environmentId, orgId } = props.target;
  const stacks = useAvalonTextStacks();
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
    if (row.control !== null && props.offered?.has(row.control)) return null;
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

  // The Space section says a low or full disk itself, so Status has no second row for it.
  const space = props.space ?? null;
  const spaceShown = space !== null && space.level !== "ok";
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
    const view = avalonHostStatusView(rows, now, props.can, m, spaceShown, props.rates);
    const tiles = avalonHostTiles(rows, space, m);
    if (view.fine === null && view.rows.length === 0) return <Quiet text={m(COPY.empty)} />;
    return (
      <>
        {tiles.length === 0 ? null : <Tiles tiles={tiles} />}
        {view.rows.map((row, index) => {
          const button = control(row);
          return (
            <View
              key={row.area}
              className={cn(
                "gap-1 px-4 py-3",
                (index > 0 || tiles.length > 0) && "border-t border-border-subtle",
              )}
            >
              <View accessible accessibilityLabel={row.accessibilityLabel} className="gap-1.5">
                <View
                  className={stacks ? "gap-0.5" : "flex-row items-baseline justify-between gap-2"}
                >
                  <Text textRole="body" className="shrink font-t3-medium text-foreground">
                    {row.title}
                  </Text>
                  <Text
                    textRole="caption"
                    className={cn(
                      "shrink-0 font-t3-medium",
                      row.state === "failing"
                        ? "text-danger-foreground"
                        : "text-warning-foreground",
                    )}
                  >
                    {row.stateLabel}
                  </Text>
                </View>
                <Text textRole="body" className="text-foreground">
                  {row.sentence}
                </Text>
                {row.action === null ? null : (
                  <Text className="text-sm text-foreground-muted">{row.action}</Text>
                )}
                {row.control === "mark_handled" && ownerLevel ? (
                  <Text className="text-sm text-foreground-muted">{m(COPY.markHandledHint)}</Text>
                ) : null}
                <Text textRole="caption" className="text-foreground-muted">
                  {row.when}
                </Text>
              </View>
              {lineFor(row) === null ? null : <DoneLine done={lineFor(row)!} />}
              {button === null ? null : <View className="pt-2">{button}</View>}
            </View>
          );
        })}
        {view.fine === null ? null : (
          <View
            className={cn("px-4 pb-3", tiles.length === 0 && "pt-3")}
            accessibilityLiveRegion="polite"
          >
            <Text textRole="caption" className="text-foreground-muted">
              {view.fine}
            </Text>
          </View>
        )}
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

const TILE_ICONS: Record<AvalonHostTile["area"], AppSymbolName> = {
  disk_space: "internaldrive",
  backup: "archivebox",
  provider_plan: "person.crop.circle",
  agents: "robot",
  connections: "cable.connector",
};
const TILE_TONES: Record<AvalonHostTile["state"], AvalonDotTone> = {
  ok: "ok",
  needs_attention: "warning",
  failing: "danger",
};

function Tiles(props: { readonly tiles: ReadonlyArray<AvalonHostTile> }) {
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  return (
    <View className="flex-row flex-wrap gap-2 p-3">
      {props.tiles.map((tile) => (
        <View
          key={tile.area}
          accessible
          accessibilityLabel={`${tile.title}, ${tile.word}`}
          className={cn(
            "gap-2 rounded-2xl bg-subtle px-3 py-2.5",
            stacks ? "w-full" : "min-w-[96px] flex-1 basis-[30%]",
          )}
        >
          <View className="flex-row items-center justify-between">
            <SymbolView
              name={TILE_ICONS[tile.area]}
              size={18}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <AvalonDot tone={TILE_TONES[tile.state]} />
          </View>
          <View>
            <Text
              numberOfLines={avalonLines(1, grows)}
              textRole="footnote"
              className="font-t3-medium text-foreground"
            >
              {tile.title}
            </Text>
            <Text textRole="caption" className="text-foreground-muted">
              {tile.word}
            </Text>
          </View>
        </View>
      ))}
    </View>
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
