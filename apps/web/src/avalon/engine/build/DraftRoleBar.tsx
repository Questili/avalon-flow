import { AVALON_DRAFT_OWNER } from "@t3tools/client-runtime/avalon/engine/drafts";
import type { AvalonEngineDraftRole } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { RotateCcwIcon, ShieldCheckIcon } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Toggle, ToggleGroup } from "../../../components/ui/toggle-group";
import { SpaceSurface } from "../../space/surfaces";
import { EngineRoleLines } from "../EngineRoleSays";

/** Role switcher and sample-sandbox controls above a draft's live preview page. */
export function DraftRoleBar(props: {
  readonly roles: ReadonlyArray<AvalonEngineDraftRole>;
  readonly role: string;
  readonly onRole: (next: string) => void;
  readonly screens?: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly screen?: string | undefined;
  readonly onScreen?: (next: string) => void;
  readonly dirty?: boolean;
  readonly resetting?: boolean;
  readonly onReset?: () => void;
  readonly interactive?: boolean;
}) {
  const gt = useGT();
  const active = props.roles.find((one) => one.id === props.role) ?? props.roles[0];
  const hasMultipleScreens = (props.screens?.length ?? 0) > 1 && props.onScreen !== undefined;

  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3 sm:px-5" data-engine-draft-role-bar>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ShieldCheckIcon className="size-3.5 shrink-0" aria-hidden />
            {gt`Try as`}
          </span>
          <div className="max-w-full overflow-x-auto">
            <ToggleGroup
              variant="segmented"
              size="sm"
              aria-label={gt`Preview role`}
              value={[props.role]}
              onValueChange={(values) => {
                const next = values[0];
                if (typeof next === "string" && next.length > 0) props.onRole(next);
              }}
            >
              {props.roles.map((one) => (
                <Toggle key={one.id} value={one.id}>
                  {one.name}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
        </div>
        {props.onReset === undefined ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={props.dirty !== true || props.resetting === true}
            aria-busy={props.resetting === true}
            onClick={props.onReset}
          >
            <RotateCcwIcon />
            {gt`Reset sample records`}
          </Button>
        )}
      </div>

      {active === undefined ? null : active.id === AVALON_DRAFT_OWNER ? (
        <p className="text-sm text-muted-foreground">{gt`Sees and can do everything in this Space.`}</p>
      ) : (
        <EngineRoleLines key={active.id} lines={active.says} />
      )}

      {hasMultipleScreens && props.screens !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
          <span className="text-xs font-medium text-muted-foreground">{gt`Screen`}</span>
          <div className="max-w-full overflow-x-auto">
            <ToggleGroup
              variant="segmented"
              size="sm"
              aria-label={gt`Preview screen`}
              value={[props.screen ?? props.screens[0]?.id ?? "home"]}
              onValueChange={(values) => {
                const next = values[0];
                if (typeof next === "string" && next.length > 0) props.onScreen?.(next);
              }}
            >
              {props.screens.map((one) => (
                <Toggle key={one.id} value={one.id}>
                  {one.label}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
        </div>
      ) : null}

      {props.interactive === true ? (
        <p className="text-xs text-muted-foreground">
          {gt`Try adding, editing or moving sample records below. Nothing real is changed.`}
        </p>
      ) : null}
    </SpaceSurface>
  );
}
