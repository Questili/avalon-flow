import { kinRoleOnlyIn } from "@t3tools/client-runtime/kin/engine/rolePeople";
import type { KinEnginePeople, KinEngineRole } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { KinSettingsRow, KinSettingsSection } from "../settings/KinSettingsLayout";
import type { KinWorkTarget } from "../useKinWork";
import { EngineRoleSays } from "./EngineRoleSays";
import { useKinEnginePersonSpaces } from "./kinEngineGovernHooks";

/** On a teammate's own page: the Spaces they can open and as what, for an owner to change. */
export function EnginePersonSpaces(props: {
  readonly target: KinWorkTarget;
  readonly person: string;
}) {
  const gt = useGT();
  const { spaces, may, busy, problem, setRoles } = useKinEnginePersonSpaces(
    props.target,
    props.person,
  );
  const [open, setOpen] = useState<string | null>(null);
  // A company without Spaces, or someone who isn't an owner, has nothing to read here.
  if (spaces._tag !== "ready" || spaces.value.spaces.length === 0) return null;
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
  return (
    <KinSettingsSection
      title={gt`Spaces`}
      description={gt`What they can open, and as what.`}
      problem={problem}
    >
      {spaces.value.spaces.map((space) => (
        <div key={space.space} data-engine-person-space={space.space}>
          <KinSettingsRow
            title={space.name}
            wrap
            detail={line(space)}
            control={
              <Button
                size="sm"
                variant="outline"
                aria-expanded={open === space.space}
                aria-label={gt`Change what they can do in ${{ space: space.name }}`}
                onClick={() => setOpen(open === space.space ? null : space.space)}
              >
                {open === space.space ? gt`Done` : gt`Change`}
              </Button>
            }
          />
          {open !== space.space ? null : (
            <div className="flex flex-col gap-4 px-4 pt-1 pb-4">
              {space.roles.map((role) => (
                <PersonRole
                  key={role.role}
                  role={role}
                  disabled={busy || !may}
                  onChange={(has) =>
                    void setRoles(space, [{ role: role.role, person: props.person, has }])
                  }
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </KinSettingsSection>
  );
}

function PersonRole(props: {
  readonly role: KinEngineRole;
  readonly disabled: boolean;
  readonly onChange: (has: boolean) => void;
}) {
  const { role } = props;
  const gt = useGT();
  const named = role.people[0];
  const all = role.everyone !== undefined;
  const only = named?.only ?? (named === undefined ? role.everyone?.only : undefined);
  return (
    <section
      aria-label={role.name}
      className="flex flex-col gap-2 rounded-lg border border-border px-3.5 py-3"
    >
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h4 className="min-w-0 truncate text-sm font-medium text-foreground">{role.name}</h4>
        <Switch
          aria-label={role.name}
          checked={named !== undefined || all}
          disabled={props.disabled || (all && named === undefined)}
          onCheckedChange={props.onChange}
        />
      </div>
      {all ? (
        <p className="text-pretty text-xs text-muted-foreground">
          {gt`Everyone on the team has this. Take it from everyone where you manage the Space.`}
        </p>
      ) : null}
      {only === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`Only in ${{ spaces: kinRoleOnlyIn(role, only).join(", ") }}.`}
        </p>
      )}
      <EngineRoleSays role={role} />
    </section>
  );
}
