import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonNeedChanges,
  avalonRoleChanges,
  avalonRoleNeeds,
  avalonRoleOnlyIn,
  type AvalonNeedPicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import type {
  AvalonEnginePeople,
  AvalonEngineRole,
  AvalonEngineRoleChange,
} from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { AvalonSettingsRow, AvalonSettingsSection } from "../settings/AvalonSettingsLayout";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { useAvalonEnginePersonSpaces } from "./avalonEngineGovernHooks";

/** On a teammate's own page: the Spaces they can open and as what, for an owner to change. */
export function EnginePersonSpaces(props: {
  readonly target: AvalonWorkTarget;
  readonly person: string;
  readonly name: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { spaces, may, busy, problem, setRoles } = useAvalonEnginePersonSpaces(
    props.target,
    props.person,
  );
  const [open, setOpen] = useState<string | null>(null);
  // A company without Spaces, or someone who isn't an owner, has nothing to read here.
  if (spaces._tag !== "ready" || spaces.value.spaces.length === 0) return null;
  const line = (space: AvalonEnginePeople) => {
    const held = space.roles.filter(
      (role) => role.everyone !== undefined || role.people.length > 0,
    );
    return held.length === 0
      ? m(AVALON_ENGINE_MANAGE_COPY.cantOpenIt)
      : held
          .map((role) =>
            role.everyone === undefined ? role.name : gt`${{ role: role.name }} (everyone)`,
          )
          .join(", ");
  };
  return (
    <AvalonSettingsSection
      title={gt`Spaces`}
      description={m(AVALON_ENGINE_MANAGE_COPY.personSpacesDetail)}
      problem={problem}
    >
      {spaces.value.spaces.map((space) => (
        <div key={space.space} data-engine-person-space={space.space}>
          <AvalonSettingsRow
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
                  person={props.person}
                  name={props.name}
                  onChange={(changes) => void setRoles(space, changes)}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </AvalonSettingsSection>
  );
}

function PersonRole(props: {
  readonly role: AvalonEngineRole;
  readonly person: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly onChange: (changes: ReadonlyArray<AvalonEngineRoleChange>) => void;
}) {
  const { role } = props;
  const gt = useGT();
  const m = useMessages();
  const named = role.people[0];
  const all = role.everyone !== undefined;
  const [picks, setPicks] = useState<AvalonNeedPicks>({});
  /** Switched on, and nothing given until the owner has seen what it wouldn't show. */
  const [asking, setAsking] = useState(false);
  const has = all || named !== undefined;
  const short = avalonRoleNeeds(role, props.person);
  const needs = has || asking ? short : [];
  const fixes = avalonNeedChanges(needs, picks, props.person);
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
          checked={has || asking}
          disabled={props.disabled || (all && named === undefined)}
          onCheckedChange={(on) => {
            setPicks({});
            setAsking(on && short.length > 0);
            if (!on && !has) return;
            if (!on || short.length === 0)
              props.onChange(avalonRoleChanges(role, props.person, on));
          }}
        />
      </div>
      {all ? (
        <p className="text-pretty text-xs text-muted-foreground">
          {m(AVALON_ENGINE_MANAGE_COPY.everyoneHasThis)}
        </p>
      ) : null}
      {only === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`Only in ${{ spaces: avalonRoleOnlyIn(role, only).join(", ") }}.`}
        </p>
      )}
      {needs.length === 0 ? null : (
        <EngineRoleNeeds
          needs={needs}
          name={props.name}
          picks={picks}
          disabled={props.disabled}
          onPick={(space, one) => setPicks((was) => ({ ...was, [space]: one }))}
          action={
            has && fixes.length === 0 ? null : (
              <Button
                size="sm"
                className="self-start"
                disabled={props.disabled}
                onClick={() => {
                  setAsking(false);
                  props.onChange([
                    ...(has ? [] : avalonRoleChanges(role, props.person, true)),
                    ...fixes,
                  ]);
                }}
              >
                {has || fixes.length === 0
                  ? gt({ context: "button, gives someone a role" })`Give role`
                  : fixes.length === 1
                    ? gt({ context: "button, gives someone two roles" })`Give both`
                    : gt({ context: "button, gives someone several roles" })`Give all`}
              </Button>
            )
          }
        />
      )}
      <EngineRoleSays role={role} />
    </section>
  );
}
