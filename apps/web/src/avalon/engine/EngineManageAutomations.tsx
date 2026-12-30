import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import type {
  AvalonEngineTrigger,
  AvalonEngineTriggerRun,
} from "@t3tools/contracts/avalonEngineTriggers";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useRouter } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/utils";
import { ACTION_ICONS } from "../avalonActionIcons";
import { AvalonConfirm } from "../AvalonConfirm";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { SPACE_HAIRLINE, SpaceNote, SpaceSurface } from "../space/surfaces";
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
        <SpaceSurface>
          <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
            {all.map((one) => (
              <li key={one.triggerId}>
                <Automation
                  one={one}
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
        </SpaceSurface>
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
      : gt`Last ran ${{ when: formatAvalonWhen(one.lastRanAt, "dateTime", { locale }) }}`;
  const history = useRuns(one.triggerId, props.runs);
  const runsShown = history.held !== null;
  return (
    <div
      className="flex flex-col gap-2 px-4 py-3"
      data-engine-automation={one.part ?? one.triggerId}
    >
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm font-medium text-foreground wrap-anywhere">{one.name}</p>
          {said === undefined ? null : (
            <p className="text-sm text-muted-foreground wrap-anywhere">{`“${said}”`}</p>
          )}
          <p
            className={cn(
              "text-xs wrap-anywhere",
              on ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {on
              ? `${gt`Acts as ${{ name: one.madeBy.name }}`} · ${ran}`
              : (one.pausedWhy ?? gt`Switched off.`)}
          </p>
        </div>
        {one.lastRanAt === null && one.part !== undefined ? null : (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`More for ${{ name: one.name }}`}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              {one.lastRanAt === null ? null : (
                <MenuItem
                  disabled={!runsShown && (history.busy || !props.online)}
                  onClick={runsShown ? history.hide : () => void history.more()}
                >
                  <ACTION_ICONS.history aria-hidden />
                  {runsShown ? gt`Hide what it has done` : gt`What it has done`}
                </MenuItem>
              )}
              {one.part === undefined ? (
                <MenuItem variant="destructive" disabled={blocked} onClick={props.onRemove}>
                  <ACTION_ICONS.remove aria-hidden />
                  {gt`Remove`}
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        )}
        <Switch
          size="sm"
          checked={on}
          disabled={blocked}
          aria-label={one.name}
          onCheckedChange={props.onSwitch}
        />
      </div>
      {missing.map((need) => (
        <NeedRow
          key={need.need}
          need={need}
          onConnect={() => openAvalonSettings(router.history, "connections")}
        />
      ))}
      {history.held === null ? null : (
        <div className="flex flex-col items-start gap-2 border-t border-border/70 pt-2">
          <ul className="flex w-full flex-col gap-2">
            {history.held.runs.map((run) => (
              <li key={`${run.at}:${run.fireKey}`} className="text-sm">
                <p className="text-foreground wrap-anywhere">{run.summary}</p>
                <p className="text-xs text-muted-foreground">
                  {formatAvalonWhen(run.at, "dateTime", { locale })}
                </p>
              </li>
            ))}
          </ul>
          {history.held.next === undefined ? null : (
            <Button
              size="xs"
              variant="ghost"
              disabled={history.busy || !props.online}
              aria-busy={history.busy}
              onClick={() => void history.more(history.held?.next)}
            >
              {gt`Show older`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** What one automation has done, read when asked for. */
function useRuns(triggerId: string, read: ReturnType<typeof useAvalonEngineAutomations>["runs"]) {
  const [held, setHeld] = useState<{
    readonly runs: ReadonlyArray<AvalonEngineTriggerRun>;
    readonly next: number | undefined;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const more = async (before?: number) => {
    setBusy(true);
    const page = await read(triggerId, before);
    setBusy(false);
    if (page === null) return;
    setHeld((had) => ({
      runs: before === undefined ? page.runs : [...(had?.runs ?? []), ...page.runs],
      next: page.next,
    }));
  };
  return { held, busy, more, hide: () => setHeld(null) };
}
