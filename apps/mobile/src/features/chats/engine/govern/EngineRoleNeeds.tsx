import { KIN_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/kin/engine/manageCopy";
import {
  kinNeedPick,
  kinNeedSays,
  type KinNeedPicks,
} from "@t3tools/client-runtime/kin/engine/rolePeople";
import type { KinEngineRoleNeed } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";

import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { EngineRoleLines } from "./EngineRoleSays";

/**
 * What a role would leave someone unable to see, and the role of another Space that fixes it, given
 * in the same tap. It is picked in plain sight and can be let go of.
 */
export function EngineRoleNeeds(props: {
  readonly needs: ReadonlyArray<KinEngineRoleNeed>;
  /** Null for everyone on the team. */
  readonly name: string | null;
  readonly picks: KinNeedPicks;
  readonly disabled: boolean;
  readonly onPick: (space: string, role: string | null) => void;
  /** Gives what is picked, where nothing around it does. Kept above the words, which can be long. */
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  return props.needs.map((need, at) => {
    const action = at === props.needs.length - 1 ? props.action : null;
    const picked = kinNeedPick(need, props.picks);
    return (
      <ListSection
        key={`${need.space}:${need.follow}`}
        {...(need.roles.length === 0
          ? { footer: m(KIN_ENGINE_MANAGE_COPY.noRoleOpens(need.name)) }
          : {})}
      >
        <ListRowLayout
          icon="exclamationmark.triangle"
          label={gt`They need more than this`}
          description={kinNeedSays(need, props.name, m)}
        />
        {need.roles.map((one) => (
          <ListToggleRow
            key={one.role}
            label={gt`Give ${{ role: one.name }} in ${{ space: need.name }} too`}
            value={picked?.role === one.role}
            disabled={props.disabled}
            onValueChange={(on) => props.onPick(need.space, on ? one.role : null)}
          />
        ))}
        {action}
        {picked === undefined ? null : <EngineRoleLines lines={picked.says} />}
      </ListSection>
    );
  });
}
