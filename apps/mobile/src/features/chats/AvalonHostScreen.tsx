import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_HOST_COPY,
  avalonBackUpLine,
  avalonFreeSpaceLine,
  avalonHostFailed,
  avalonHostPageView,
  avalonRetryLine,
  type AvalonHostPageView,
} from "@t3tools/client-runtime/avalon/avalonHostCare";
import { avalonHostButtons } from "@t3tools/client-runtime/avalon/avalonHostActions";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonComputerNotice, AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { subscribeAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonGateView, AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { avalonClient, refreshAvalonHost } from "./state/avalonClient";
import { AvalonHostTroubleCard, type AvalonHostTapDone } from "./widgets/AvalonHostTroubleCard";
import { AvalonHostStatus, type AvalonHostScreenTap } from "./AvalonHostStatus";
import { useAvalonGate } from "./state/useAvalonHost";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonHostParams = { readonly environmentId: string; readonly orgId: string };

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Settings › Avalon's computer on the phone: the same glance and the same four taps as on web. */
export function AvalonHostScreen({ route }: StaticScreenProps<AvalonHostParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <AvalonWorkFrame title={AVALON_HOST_COPY.title} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={AVALON_HOST_COPY.title}
          detail={AVALON_HOST_COPY.unreadable}
        />
      </AvalonWorkFrame>
    );
  return <Permitted environmentId={environmentId} orgId={orgId} />;
}

function Permitted(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.hostStatusRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const result = useAtomValue(avalonClient.hostStatus(query));
  const list = useAtomValue(avalonClient.hostStatusList(query));
  const now = useNowMinuteMs();
  const refresh = () => refreshAvalonHost(props.environmentId, props.orgId);
  const back = () => navigation.goBack();
  const { environmentId, orgId } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host pushes no change for most areas, so coming back to the app or to this screen reads them again.
  useEffect(() => {
    const reread = () => refreshAvalonHost(environmentId, orgId);
    const leave = navigation.addListener("focus", reread);
    const sleep = subscribeAppActive(reread);
    return () => {
      leave();
      sleep();
    };
  }, [navigation, environmentId, orgId]);
  const pull = { refreshing: result.waiting || list.waiting, onRefresh: refresh };
  if (gate !== null)
    return (
      <AvalonWorkFrame title={AVALON_HOST_COPY.title} onBack={back}>
        <AvalonGateView
          gate={gate}
          refused={AVALON_HOST_COPY.onlyOwner}
          label={AVALON_HOST_COPY.title}
        />
      </AvalonWorkFrame>
    );
  const status = Option.getOrNull(AsyncResult.value(result));
  if (status === null)
    return (
      <AvalonWorkFrame title={AVALON_HOST_COPY.title} onBack={back} pull={pull}>
        <AvalonHostStatus target={props} can={null} taps={null} />
        {AsyncResult.isFailure(result) ? (
          <AvalonLoadFailed title={AVALON_HOST_COPY.unreadable} cause={null} onRetry={refresh} />
        ) : (
          <AvalonWorkLoading label={AVALON_HOST_COPY.title} />
        )}
      </AvalonWorkFrame>
    );
  return (
    <AvalonWorkFrame
      title={AVALON_HOST_COPY.title}
      onBack={back}
      refresh={{ accessibilityLabel: "Refresh", onPress: refresh }}
      pull={pull}
    >
      <Host
        notices={status.notices ?? []}
        target={props}
        view={avalonHostPageView(status, now)}
        rows={Option.getOrNull(AsyncResult.value(list)) ?? []}
        now={now}
        onChanged={refresh}
      />
    </AvalonWorkFrame>
  );
}

type Tap = { readonly busy: boolean; readonly line: string | null; readonly failed: boolean };
const IDLE: Tap = { busy: false, line: null, failed: false };

function useTap<A>(
  run: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
  line: (value: A) => string,
  after: () => void,
) {
  const [tap, setTap] = useState<Tap>(IDLE);
  const go = async () => {
    if (tap.busy) return;
    setTap({ busy: true, line: null, failed: false });
    const result = await run();
    after();
    setTap(
      AsyncResult.isSuccess(result)
        ? { busy: false, line: line(result.value), failed: false }
        : {
            busy: false,
            line: avalonHostFailed(
              AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
            ),
            failed: true,
          },
    );
  };
  return { tap, go };
}

const shared = (one: { tap: Tap; go: () => Promise<void> }): AvalonHostScreenTap => ({
  busy: one.tap.busy,
  line: one.tap.line,
  failed: one.tap.failed,
  go: () => void one.go(),
});

function TapLine(props: { readonly tap: Tap }) {
  return props.tap.line === null ? null : (
    <Text
      textRole="caption"
      accessibilityRole={props.tap.failed ? "alert" : undefined}
      accessibilityLiveRegion="polite"
      className={
        props.tap.failed ? "font-t3-medium text-danger-foreground" : "text-foreground-muted"
      }
    >
      {props.tap.line}
    </Text>
  );
}

function Line(props: {
  readonly title: string;
  readonly detail?: string | null;
  readonly tone?: "warn" | "error";
}) {
  return (
    <View className="min-h-14 justify-center gap-1 px-4 py-3">
      <Text
        textRole="body"
        className={cn(
          props.tone === "error"
            ? "text-danger-foreground"
            : props.tone === "warn"
              ? "text-warning-foreground"
              : "text-foreground",
        )}
      >
        {props.title}
      </Text>
      {props.detail == null ? null : (
        <Text className="text-sm text-foreground-muted">{props.detail}</Text>
      )}
    </View>
  );
}

const BAR: Record<"ok" | "low" | "out", string> = {
  ok: "bg-primary",
  low: "bg-warning-foreground",
  out: "bg-danger-foreground",
};

function Host(props: {
  readonly target: AvalonWorkTarget;
  readonly view: AvalonHostPageView;
  readonly rows: ReadonlyArray<AvalonHostStatusRow>;
  readonly now: number;
  readonly notices: ReadonlyArray<AvalonComputerNotice>;
  readonly onChanged: () => void;
}) {
  const { view, target, onChanged } = props;
  const query = { environmentId: target.environmentId, input: { orgId: target.orgId } };
  // A teammate handed the company reads the computer; its taps stay with owners.
  const canAct = useAtomValue(avalonClient.hostFreeSpace.permissionAtom(target.environmentId));
  const freeSpace = useAtomCommand(avalonClient.hostFreeSpace, { reportFailure: false });
  const backUp = useAtomCommand(avalonClient.hostBackUpNow, { reportFailure: false });
  const retry = useAtomCommand(avalonClient.hostRetry, { reportFailure: false });
  const free = useTap(() => freeSpace(query), avalonFreeSpaceLine, onChanged);
  const backup = useTap(() => backUp(query), avalonBackUpLine, onChanged);
  const again = useTap(() => retry(query), avalonRetryLine, onChanged);
  // A trouble card's tap result outlives the card: a fixed trouble leaves the list.
  const [troubleDone, setTroubleDone] = useState<AvalonHostTapDone>(null);
  const { space } = view;
  const can = canAct
    ? {
        canFreeSpace: view.canFreeSpace,
        canBackUp: view.backup?.canBackUp === true,
        canRetry: view.canRetry,
      }
    : null;
  const { offered, inSection } = avalonHostButtons({
    view,
    rows: props.rows,
    now: props.now,
    can,
    cards: "all",
  });
  const freeHere = can?.canFreeSpace === true && inSection("free_space");
  const backUpHere = can?.canBackUp === true && inSection("back_up");
  const retryHere = can?.canRetry === true && inSection("retry");
  return (
    <>
      <AvalonHostStatus
        target={target}
        notices={props.notices}
        space={space}
        rates={view.rates}
        offered={offered}
        can={can}
        taps={
          canAct
            ? { free_space: shared(free), back_up: shared(backup), retry: shared(again) }
            : null
        }
      />
      {/* Every open trouble with its own taps, whether or not a notice reached a chat. */}
      {view.failing.length === 0 && troubleDone === null ? null : (
        <View className="gap-2">
          {view.failing.map((failing) => (
            <AvalonHostTroubleCard
              key={failing.key}
              widget={{ ...failing.widget, orgId: target.orgId }}
              environmentId={target.environmentId}
              onDone={setTroubleDone}
            />
          ))}
          {troubleDone === null ? null : (
            <Text
              textRole="caption"
              accessibilityRole={troubleDone.failed ? "alert" : undefined}
              accessibilityLiveRegion="polite"
              className={cn(
                "px-1",
                troubleDone.failed
                  ? "font-t3-medium text-danger-foreground"
                  : "text-foreground-muted",
              )}
            >
              {troubleDone.line}
            </Text>
          )}
        </View>
      )}
      <ListSection title={AVALON_HOST_COPY.space}>
        {space === null ? (
          <Line title={AVALON_HOST_COPY.noSpaceReading} />
        ) : (
          <View className="gap-3 px-4 py-3">
            <Text
              textRole="body"
              className={cn(
                space.level === "out"
                  ? "text-danger-foreground"
                  : space.level === "low"
                    ? "text-warning-foreground"
                    : "text-foreground",
              )}
            >
              {space.level === "ok"
                ? space.line
                : `${space.level === "out" ? AVALON_HOST_COPY.out : AVALON_HOST_COPY.low}: ${space.line}`}
            </Text>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel={space.line}
              accessibilityValue={{ min: 0, max: 100, now: Math.round(space.used * 100) }}
              className="h-1.5 w-full overflow-hidden rounded-full bg-subtle-strong"
            >
              <View
                className={cn("h-full rounded-full", BAR[space.level])}
                style={{ width: `${Math.round(space.used * 100)}%` }}
              />
            </View>
            {space.level === "ok" ? null : (
              <Text className="text-sm text-foreground-muted">{AVALON_HOST_COPY.lowDetail}</Text>
            )}
            {space.parts.map((part) => (
              <View key={part.name} className="flex-row flex-wrap justify-between gap-x-4">
                <Text className="text-sm text-foreground-muted">{part.name}</Text>
                <Text className="text-sm text-foreground">{part.value}</Text>
              </View>
            ))}
            {space.partsNote === null ? null : (
              <Text className="text-sm text-foreground-muted">{space.partsNote}</Text>
            )}
          </View>
        )}
        {freeHere || free.tap.line !== null ? (
          <View className="gap-3 px-4 pb-3">
            <TapLine tap={free.tap} />
            {freeHere ? (
              <Button
                size="compact"
                tone="outline"
                label={AVALON_HOST_COPY.freeSpace}
                loading={free.tap.busy}
                onPress={() => void free.go()}
              />
            ) : null}
          </View>
        ) : null}
      </ListSection>

      {view.backup === null ? null : (
        <ListSection title={AVALON_HOST_COPY.backups}>
          <View className="gap-3 px-4 py-3">
            <Text
              textRole="body"
              className={
                view.backup.problem !== null || view.backup.title === AVALON_HOST_COPY.noBackupYet
                  ? "text-warning-foreground"
                  : "text-foreground"
              }
            >
              {view.backup.title}
            </Text>
            {view.backup.problem === null ? null : (
              <Text className="text-sm text-foreground-muted">
                {[view.backup.problem, view.backup.detail].filter(Boolean).join(": ")}
              </Text>
            )}
            {inSection("back_up") ? <TapLine tap={backup.tap} /> : null}
            {backUpHere ? (
              <Button
                size="compact"
                tone="outline"
                label={AVALON_HOST_COPY.backUp}
                loading={backup.tap.busy}
                onPress={() => void backup.go()}
              />
            ) : null}
          </View>
        </ListSection>
      )}

      <ListSection title={AVALON_HOST_COPY.agents}>
        <Line title={view.running} detail={view.waiting} />
        {retryHere || (inSection("retry") && again.tap.line !== null) ? (
          <View className="gap-3 px-4 py-3">
            <TapLine tap={again.tap} />
            {retryHere ? (
              <Button
                size="compact"
                tone="outline"
                label={AVALON_HOST_COPY.retry}
                loading={again.tap.busy}
                onPress={() => void again.go()}
              />
            ) : null}
          </View>
        ) : null}
      </ListSection>

      <ListSection title={AVALON_HOST_COPY.about}>
        <Line title={AVALON_HOST_COPY.version} detail={view.version} />
        <Line title={AVALON_HOST_COPY.restarted} detail={view.restarted} />
      </ListSection>
    </>
  );
}
