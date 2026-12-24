import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  formatAvalonWhen,
  type AvalonEngineTrigger,
  type AvalonEngineTriggerRun,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { AvalonConfirm } from "../AvalonConfirm";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { SpaceNote, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { NeedRow } from "./EngineNeeds";
import { useAvalonEngineAutomations } from "./avalonEngineGovernHooks";

/** What a Space does by itself: each can be switched off without changing the Space. */
export function EngineManageAutomations(props: EngineManagePartProps) {
  const { target, space, online } = props;
  const gt = useGT();
  const m = useMessages();
  const { automations, refresh, may, busy, problem, clear, switchTo, remove, runs } =
    useAvalonEngineAutomations(target, space.space);
  const [removing, setRemoving] = useState<AvalonEngineTrigger | null>(null);
  if (automations._tag !== "ready")
    return <ManageGap target={target} state={automations} online={online} onRetry={refresh} />;
  const all = automations.value.triggers;
  const blocked = busy || !online || !may;
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      {all.length === 0 ? (
        <SpaceNote>{m(AVALON_ENGINE_MANAGE_COPY.noAutomations)}</SpaceNote>
      ) : (
        <ul className="flex flex-col gap-3">
          {all.map((one) => (
            <li key={one.triggerId}>
              <Automation
                one={one}
                zone={props.zone}
                blocked={blocked}
                online={online}
                onSwitch={(on) => {
                  clear();
                  void switchTo(one.triggerId, on);
                }}
                onRemove={() => {
                  clear();
                  setRemoving(one);
                }}
                runs={runs}
              />
            </li>
          ))}
        </ul>
      )}
      <AvalonConfirm
        ask={
          removing === null
            ? null
            : {
                title: m(AVALON_ENGINE_MANAGE_COPY.removeThisAutomation),
                detail: m(AVALON_ENGINE_MANAGE_COPY.removeAutomationDetail(removing.name)),
                action: gt`Remove`,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (removing !== null) void remove(removing.triggerId);
        }}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}

function Automation(props: {
  readonly one: AvalonEngineTrigger;
  readonly zone: string | undefined;
  readonly blocked: boolean;
  readonly online: boolean;
  readonly onSwitch: (on: boolean) => void;
  readonly onRemove: () => void;
  readonly runs: ReturnType<typeof useAvalonEngineAutomations>["runs"];
}) {
  const { one, blocked } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const router = useRouter();
  const on = one.state === "active";
  const missing = on ? one.needs.filter((need) => !need.ready) : [];
  const said = one.action.say;
  const ran =
    one.lastRanAt === null
      ? m(AVALON_ENGINE_MANAGE_COPY.hasntRunYet)
      : gt`Last ran ${{ when: formatAvalonWhen(one.lastRanAt, "dateTime", { zone: props.zone, locale }) }}`;
  return (
    <SpaceSurface
      className="flex flex-col gap-2 px-4 py-3.5"
      data-engine-automation={one.part ?? one.triggerId}
    >
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-sm font-medium text-foreground wrap-anywhere">
          {one.name}
        </p>
        <Switch
          size="sm"
          checked={on}
          disabled={blocked}
          aria-label={one.name}
          onCheckedChange={props.onSwitch}
        />
      </div>
      {said === undefined ? null : (
        <p className="text-sm text-muted-foreground wrap-anywhere">{`“${said}”`}</p>
      )}
      {missing.map((need) => (
        <NeedRow
          key={need.need}
          need={need}
          onConnect={() => openAvalonSettings(router.history, "connections")}
        />
      ))}
      {on ? null : (
        <p className="text-sm text-foreground wrap-anywhere">
          {one.pausedWhy ?? gt`Switched off.`}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {on ? gt`Acts as ${{ name: one.madeBy.name }}. ${{ ran }}.` : gt`${{ ran }}.`}
      </p>
      {one.lastRanAt === null && one.part !== undefined ? null : (
        <div className="flex flex-wrap items-start gap-1">
          {one.lastRanAt === null ? null : (
            <Runs
              triggerId={one.triggerId}
              zone={props.zone}
              online={props.online}
              read={props.runs}
            />
          )}
          {one.part === undefined ? (
            <Button size="xs" variant="ghost" disabled={blocked} onClick={props.onRemove}>
              {gt`Remove`}
            </Button>
          ) : null}
        </div>
      )}
    </SpaceSurface>
  );
}

/** What one automation has done, read when asked for. */
function Runs(props: {
  readonly triggerId: string;
  readonly zone: string | undefined;
  readonly online: boolean;
  readonly read: ReturnType<typeof useAvalonEngineAutomations>["runs"];
}) {
  const gt = useGT();
  const locale = useLocale();
  const [held, setHeld] = useState<{
    readonly runs: ReadonlyArray<AvalonEngineTriggerRun>;
    readonly next: number | undefined;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const more = async (before?: number) => {
    setBusy(true);
    const page = await props.read(props.triggerId, before);
    setBusy(false);
    if (page === null) return;
    setHeld((had) => ({
      runs: before === undefined ? page.runs : [...(had?.runs ?? []), ...page.runs],
      next: page.next,
    }));
  };
  if (held === null)
    return (
      <Button
        size="xs"
        variant="ghost"
        disabled={busy || !props.online}
        aria-busy={busy}
        aria-expanded={false}
        onClick={() => void more()}
      >
        {gt`What it has done`}
      </Button>
    );
  return (
    <div className="flex w-full flex-col items-start gap-2">
      <Button size="xs" variant="ghost" aria-expanded onClick={() => setHeld(null)}>
        {gt`Hide what it has done`}
      </Button>
      <ul className="flex w-full flex-col gap-2 border-t border-border/70 pt-2">
        {held.runs.map((run) => (
          <li key={`${run.at}:${run.fireKey}`} className="text-sm">
            <p className="text-foreground wrap-anywhere">{run.summary}</p>
            <p className="text-xs text-muted-foreground">
              {formatAvalonWhen(run.at, "dateTime", { zone: props.zone, locale })}
            </p>
          </li>
        ))}
      </ul>
      {held.next === undefined ? null : (
        <Button
          size="xs"
          variant="ghost"
          disabled={busy || !props.online}
          aria-busy={busy}
          onClick={() => void more(held.next)}
        >
          {gt`Show older`}
        </Button>
      )}
    </div>
  );
}
