import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonNeedPick,
  avalonNeedSays,
  type AvalonNeedPicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import type { AvalonEngineRoleNeed } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { Toggle } from "../../components/ui/toggle";
import { EngineRoleSays } from "./EngineRoleSays";

/**
 * What a role would leave someone unable to see, and the role of another Space that fixes it, given
 * in the same tap. It is picked in plain sight and can be let go of.
 */
export function EngineRoleNeeds(props: {
  readonly needs: ReadonlyArray<AvalonEngineRoleNeed>;
  /** Null for everyone on the team. */
  readonly name: string | null;
  readonly picks: AvalonNeedPicks;
  readonly disabled: boolean;
  readonly onPick: (space: string, role: string | null) => void;
  /** Gives what is picked, where nothing around it does. Kept above the words, which can be long. */
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  return props.needs.map((need, at) => {
    const action = at === props.needs.length - 1 ? props.action : null;
    const picked = avalonNeedPick(need, props.picks);
    return (
      <div
        key={`${need.space}:${need.follow}`}
        className="flex flex-col gap-2.5 rounded-lg border border-border px-3.5 py-3 text-start"
        data-engine-role-need={need.space}
      >
        <p role="status" className="text-pretty text-sm text-warning-foreground">
          {avalonNeedSays(need, props.name, m)}
        </p>
        {need.roles.length === 0 ? (
          <p className="text-pretty text-sm text-muted-foreground">
            {m(AVALON_ENGINE_MANAGE_COPY.noRoleOpens(need.name))}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">
                {gt({ context: "before roles given together with another" })`Give this too:`}
              </span>
              {need.roles.map((one) => (
                <Toggle
                  key={one.role}
                  variant="choice"
                  size="sm"
                  pressed={picked?.role === one.role}
                  disabled={props.disabled}
                  onPressedChange={(on) => props.onPick(need.space, on ? one.role : null)}
                >
                  {gt`${{ role: one.name }} in ${{ space: need.name }}`}
                </Toggle>
              ))}
            </div>
          </>
        )}
        {action}
        {picked === undefined ? null : (
          <EngineRoleSays role={{ ...picked, in: [{ ...need, says: picked.says }] }} />
        )}
      </div>
    );
  });
}
