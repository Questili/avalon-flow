import { kinRoleOnlyIn } from "@t3tools/client-runtime/kin/engine/rolePeople";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import type { KinEnginePeople, KinEngineRole } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { kinHaptics } from "../../kinHaptics";
import { useKinHostAt } from "../../state/useKinHost";
import type { KinWorkTarget } from "../../state/useKinWork";
import { GovernNotice } from "./EngineGovernParts";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked } from "./governState";
import { useKinEngineOwner, useKinEnginePersonSpaces } from "./useKinEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;
interface PersonProps {
  readonly target: KinWorkTarget;
  readonly person: string;
  readonly name: string;
}

/** On a teammate's own page: the Spaces they can open and as what, for an owner to change. */
export function EnginePersonSpaces(props: PersonProps) {
  return useKinEngineOwner(props.target.environmentId) ? <PersonSpaces {...props} /> : null;
}

function PersonSpaces({ target, person, name }: PersonProps) {
  const gt = useGT();
  const { spaces, may, busy, problem, clear, setRoles } = useKinEnginePersonSpaces(target, person);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const [open, setOpen] = useState<string | null>(null);
  // A company without Spaces has nothing to say here.
  if (spaces._tag !== "ready" || spaces.value.spaces.length === 0) return null;
  const blocked = governBlocked({ online, may, busy });
  const line = (space: KinEnginePeople) => {
    const held = space.roles.filter(
      (role) => role.everyone !== undefined || role.people.length > 0,
    );
    return held.length === 0
      ? gt`Can't open it`
      : held
          .map((role) =>
            role.everyone === undefined ? role.name : gt`${{ role: role.name }} (everyone)`,
          )
          .join(", ");
  };
  const note = (role: KinEngineRole) => {
    const only = role.people[0]?.only ?? role.everyone?.only;
    return [
      ...(role.everyone === undefined
        ? []
        : [gt`Everyone on the team has this. Take it from everyone where you manage the Space.`]),
      ...(only === undefined
        ? []
        : [gt`Only in ${{ spaces: kinRoleOnlyIn(role, only).join(", ") }}.`]),
    ].join(" ");
  };
  const change = async (space: KinEnginePeople, role: string, has: boolean) => {
    if (await setRoles(space, [{ role, person, has }])) kinHaptics.success();
    else kinHaptics.error();
  };
  const shown = spaces.value.spaces.find((one) => one.space === open);
  return (
    <>
      <ListSection title={gt`Spaces`} footer={gt`What they can open, and as what.`}>
        {spaces.value.spaces.map((space) => (
          <ListRow
            key={space.space}
            label={space.name}
            description={line(space)}
            onPress={() => {
              clear();
              setOpen(space.space);
            }}
          />
        ))}
      </ListSection>
      {shown === undefined ? null : (
        <Sheet
          title={gt`${{ name }} in ${{ space: shown.name }}`}
          open
          onClose={() => setOpen(null)}
        >
          <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
            <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
            {shown.roles.map((role) => {
              const named = role.people.length > 0;
              const footer = note(role);
              return (
                <ListSection key={role.role} {...(footer === "" ? {} : { footer })}>
                  <ListToggleRow
                    label={role.name}
                    value={named || role.everyone !== undefined}
                    disabled={blocked || (role.everyone !== undefined && !named)}
                    onValueChange={(has) => void change(shown, role.role, has)}
                  />
                  <EngineRoleSays role={role} />
                </ListSection>
              );
            })}
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}
