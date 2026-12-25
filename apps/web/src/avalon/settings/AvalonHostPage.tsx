import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_HOST_COPY,
  avalonBackUpLine,
  avalonFreeSpaceLine,
  avalonHostFailed,
  avalonHostPageView,
  avalonHostTroubleCardView,
  avalonHostWhen,
  avalonRetryLine,
  type AvalonHostFailingView,
  type AvalonHostSpaceView,
} from "@t3tools/client-runtime/avalon/avalonHostCare";
import {
  avalonHostStatusView,
  type AvalonHostStatusControl,
} from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AvalonHostTroubleCard,
  avalonTroubleMainAction,
  type AvalonHostTapDone,
} from "../AvalonHostTroubleCard";
import { avalonClient, refreshAvalonHost } from "../avalonClient";
import { useNowMinuteMs } from "../useAvalonClock";
import {
  AvalonSettingsFacts,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./AvalonSettingsLayout";
import { AvalonPhoneAppsSection } from "./AvalonPhoneAppsSection";
import { AvalonHostStatusPart, type AvalonHostPageTap } from "./AvalonHostStatusPart";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

type Tap = { readonly busy: boolean; readonly done: string | null; readonly failed: string | null };
const IDLE: Tap = { busy: false, done: null, failed: null };

/**
 * One fixed operation's tap: busy while it runs, then its result line or the failure. A second tap
 * while one runs does nothing; the host makes a repeat harmless anyway.
 */
function useHostTap<A>(
  run: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
  line: (value: A) => string,
  after: () => void,
) {
  const [tap, setTap] = useState<Tap>(IDLE);
  const go = async () => {
    if (tap.busy) return;
    setTap({ busy: true, done: null, failed: null });
    const result = await run();
    after();
    setTap(
      AsyncResult.isSuccess(result)
        ? { busy: false, done: line(result.value), failed: null }
        : {
            busy: false,
            done: null,
            failed: avalonHostFailed(
              AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
            ),
          },
    );
  };
  return { tap, go };
}

const shared = (
  one: { tap: Tap; go: () => Promise<void> },
  busyLabel: string,
): AvalonHostPageTap => ({
  busy: one.tap.busy,
  busyLabel,
  line: one.tap.failed ?? one.tap.done,
  failed: one.tap.failed !== null,
  go: () => void one.go(),
});

/** Company holders can read the computer's status. Host actions stay with owners. */
export function AvalonHostPage(props: AvalonSettingsTarget) {
  const canRead = useAtomValue(avalonClient.hostStatusRead.permissionAtom(props.environmentId));
  return canRead ? <HostPage {...props} /> : null;
}

function HostPage(props: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }) {
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const result = useAtomValue(avalonClient.hostStatus(query));
  const canAct = useAtomValue(avalonClient.hostFreeSpace.permissionAtom(props.environmentId));
  const refresh = () => refreshAvalonHost(props.environmentId, props.orgId);
  const freeSpace = useAtomCommand(avalonClient.hostFreeSpace, { reportFailure: false });
  const backUp = useAtomCommand(avalonClient.hostBackUpNow, { reportFailure: false });
  const retry = useAtomCommand(avalonClient.hostRetry, { reportFailure: false });
  const free = useHostTap(() => freeSpace(query), avalonFreeSpaceLine, refresh);
  const backup = useHostTap(() => backUp(query), avalonBackUpLine, refresh);
  const again = useHostTap(() => retry(query), avalonRetryLine, refresh);
  const status = Option.getOrNull(AsyncResult.value(result));
  const areas = Option.getOrNull(
    AsyncResult.value(useAtomValue(avalonClient.hostStatusList(query))),
  );
  const now = useNowMinuteMs();
  // A trouble card's tap result outlives the card: a fixed trouble leaves the list.
  const [troubleDone, setTroubleDone] = useState<AvalonHostTapDone>(null);

  if (status === null)
    return (
      <AvalonSettingsPage>
        <AvalonHostStatusPart {...props} can={null} taps={null} />
        <AvalonSettingsSection title={AVALON_HOST_COPY.space} searchId="avalon-host-space">
          {AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={refresh}>
              {AVALON_HOST_COPY.unreadable}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={3} />
          )}
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );

  const view = avalonHostPageView(status, now);
  const can = canAct
    ? {
        canFreeSpace: view.canFreeSpace,
        canBackUp: view.backup?.canBackUp === true,
        canRetry: view.canRetry,
      }
    : null;
  const spaceShown = view.space !== null && view.space.level !== "ok";
  // One problem, one button: a trouble's card has it first, then its Status row, then its section.
  // The Space section always has its own, as it draws the problem itself.
  const byCard = new Set<AvalonHostStatusControl>(canAct ? cardControls(view.failing, now) : []);
  const offered = new Set(byCard).add("free_space");
  if (view.failing.length > 0) offered.add("retry");
  const byStatus = new Set(
    avalonHostStatusView(areas ?? [], now, can, undefined, spaceShown).rows.flatMap((row) =>
      row.control === null || offered.has(row.control) ? [] : [row.control],
    ),
  );
  // An open trouble says what to do next, so the Agents section never adds its own Try again.
  const inSection = (control: AvalonHostStatusControl) =>
    !byCard.has(control) &&
    !byStatus.has(control) &&
    !(control === "retry" && view.failing.length > 0);
  return (
    <AvalonSettingsPage>
      <AvalonHostStatusPart
        {...props}
        notices={status.notices ?? []}
        spaceShown={spaceShown}
        offered={offered}
        can={can}
        taps={{
          free_space: shared(free, AVALON_HOST_COPY.freeing),
          back_up: shared(backup, AVALON_HOST_COPY.backingUp),
          retry: shared(again, AVALON_HOST_COPY.retrying),
        }}
      />
      {/* Every open trouble with its own taps, whether or not a notice reached a chat. */}
      {view.failing.length === 0 && troubleDone === null ? null : (
        <div className="flex flex-col gap-2">
          {view.failing.map((failing) => (
            <AvalonHostTroubleCard
              key={failing.key}
              widget={{ ...failing.widget, orgId: props.orgId }}
              environmentId={props.environmentId}
              onDone={setTroubleDone}
            />
          ))}
          {troubleDone === null ? null : (
            <p
              role={troubleDone.failed ? "alert" : "status"}
              className={
                troubleDone.failed
                  ? "px-1 text-xs font-medium text-destructive-foreground"
                  : "px-1 text-xs text-muted-foreground"
              }
            >
              {troubleDone.line}
            </p>
          )}
        </div>
      )}
      <AvalonSettingsSection
        title={AVALON_HOST_COPY.space}
        searchId="avalon-host-space"
        action={
          can?.canFreeSpace && inSection("free_space") ? (
            <TapButton tap={free.tap} busyLabel={AVALON_HOST_COPY.freeing} onTap={free.go}>
              {AVALON_HOST_COPY.freeSpace}
            </TapButton>
          ) : undefined
        }
        problem={free.tap.failed}
      >
        {view.space === null ? (
          <AvalonSettingsRow title={AVALON_HOST_COPY.noSpaceReading} wrap />
        ) : (
          <SpaceBlock space={view.space} done={free.tap.done} />
        )}
      </AvalonSettingsSection>

      {view.backup === null ? null : (
        <AvalonSettingsSection
          title={AVALON_HOST_COPY.backups}
          searchId="avalon-backups"
          action={
            can?.canBackUp && inSection("back_up") ? (
              <TapButton tap={backup.tap} busyLabel={AVALON_HOST_COPY.backingUp} onTap={backup.go}>
                {AVALON_HOST_COPY.backUp}
              </TapButton>
            ) : undefined
          }
          problem={inSection("back_up") ? backup.tap.failed : null}
        >
          <AvalonSettingsRow
            title={view.backup.title}
            detail={(inSection("back_up") ? backup.tap.done : null) ?? view.backup.detail}
            wrap={!view.backup.canBackUp}
            status={
              view.backup.problem === null ? null : (
                <AvalonSettingsStatus tone="attention">{view.backup.problem}</AvalonSettingsStatus>
              )
            }
          />
        </AvalonSettingsSection>
      )}

      <AvalonSettingsSection
        title={AVALON_HOST_COPY.agents}
        action={
          can?.canRetry && inSection("retry") ? (
            <TapButton tap={again.tap} busyLabel={AVALON_HOST_COPY.retrying} onTap={again.go}>
              {AVALON_HOST_COPY.retry}
            </TapButton>
          ) : undefined
        }
        problem={inSection("retry") ? again.tap.failed : null}
      >
        <AvalonSettingsRow
          title={view.running}
          detail={(inSection("retry") ? again.tap.done : null) ?? view.waiting}
        />
      </AvalonSettingsSection>

      <AvalonPhoneAppsSection environmentId={props.environmentId} now={now} />

      <AvalonSettingsSection title={AVALON_HOST_COPY.about}>
        <AvalonSettingsFacts
          facts={[
            { label: AVALON_HOST_COPY.version, value: view.version },
            { label: AVALON_HOST_COPY.restarted, value: view.restarted },
          ]}
        />
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  );
}

/** The page's own controls that the trouble cards on it lead with. */
function* cardControls(
  failing: ReadonlyArray<AvalonHostFailingView>,
  now: number,
): Generator<AvalonHostStatusControl> {
  for (const { widget } of failing) {
    const view = avalonHostTroubleCardView(widget, avalonHostWhen(now));
    const action = view === null ? undefined : avalonTroubleMainAction(view.actions)?.action;
    if (action === "free_space" || action === "retry" || action === "back_up") yield action;
    if (action === "open_connection") yield "open_connections";
  }
}

function TapButton(props: {
  readonly tap: Tap;
  readonly busyLabel: string;
  readonly onTap: () => void;
  readonly children: string;
}) {
  return (
    <Button size="xs" variant="outline" disabled={props.tap.busy} onClick={props.onTap}>
      {props.tap.busy ? props.busyLabel : props.children}
    </Button>
  );
}

const BAR: Record<AvalonHostSpaceView["level"], string> = {
  ok: "bg-primary",
  low: "bg-warning",
  out: "bg-destructive",
};

function SpaceBlock(props: { readonly space: AvalonHostSpaceView; readonly done: string | null }) {
  const { space } = props;
  const percent = Math.round(space.used * 100);
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <span
          className={cn(
            "text-sm font-medium tabular-nums",
            space.level === "out"
              ? "text-destructive-foreground"
              : space.level === "low"
                ? "text-warning-foreground"
                : "text-foreground",
          )}
        >
          {space.level === "ok"
            ? space.line
            : `${space.level === "out" ? AVALON_HOST_COPY.out : AVALON_HOST_COPY.low}: ${space.line}`}
        </span>
      </div>
      <div
        role="meter"
        aria-label={space.line}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn("h-full rounded-full", BAR[space.level])}
          style={{ width: `${percent}%` }}
        />
      </div>
      {space.level === "ok" ? null : (
        <p className="text-xs text-muted-foreground">{AVALON_HOST_COPY.lowDetail}</p>
      )}
      {space.parts.length === 0 ? (
        space.partsNote === null ? null : (
          <p className="text-xs text-muted-foreground">{space.partsNote}</p>
        )
      ) : (
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
          {space.parts.map((part) => (
            <div key={part.name} className="contents">
              <dt className="text-muted-foreground">{part.name}</dt>
              <dd className="text-end text-foreground tabular-nums">{part.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {props.done === null ? null : (
        <p role="status" className="text-xs text-muted-foreground">
          {props.done}
        </p>
      )}
    </div>
  );
}
