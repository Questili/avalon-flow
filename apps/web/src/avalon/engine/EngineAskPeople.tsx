import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonPickedNames,
  avalonPickNeeds,
  avalonPickRole,
  avalonRolePickChanges,
  type AvalonNeedPicks,
  type AvalonRolePicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import { avalonWorkPrincipalKey } from "@t3tools/client-runtime/avalon/avalonWork";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { useGT, useLocale, useMessages } from "gt-react";
import { PlusIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Toggle } from "../../components/ui/toggle";
import { AvalonCardPresses } from "../AvalonCardPresses";
import { AvalonPeoplePickerButton } from "../AvalonPeoplePicker";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { useAvalonEnginePeople } from "./avalonEngineGovernHooks";

/** Names a role shows to tap before the rest are found by typing. */
const NAMES = 8;
const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Asked once, where a Space was just published: who should have it. Nothing is given until the tap. */
export function EngineAskPeople(props: {
  readonly target: AvalonWorkTarget;
  /** What went live with nobody but owners in it. */
  readonly spaces: ReadonlyArray<string>;
  readonly online: boolean;
  readonly onDone: () => void;
}) {
  const { target, spaces, online } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const resolve = useMessages();
  const [picks, setPicks] = useState<AvalonRolePicks>({});
  const [needPicks, setNeedPicks] = useState<AvalonNeedPicks>({});
  const { people, refresh, may, busy, problem, setRoles } = useAvalonEnginePeople(
    target,
    spaces[0]!,
    spaces.slice(1),
  );
  if (people._tag === "loading") return null;
  if (people._tag !== "ready")
    return <ManageGap target={target} state={people} online={online} onRetry={refresh} />;
  const read = people.value;
  // With nobody but owners in the company there is nobody to ask about.
  if (read.team.length === 0) return null;
  const changes = avalonRolePickChanges(read, picks, needPicks);
  const blocked = busy || !online || !may;
  const names = [...new Set(read.roles.flatMap((role) => role.in.map((part) => part.name)))];
  const give = async () => {
    if (!(await setRoles(read, changes))) return;
    props.onDone();
  };
  const title =
    names.length === 1
      ? m(AVALON_ENGINE_MANAGE_COPY.whoCanOpen)
      : m(AVALON_ENGINE_MANAGE_COPY.whoCanOpenThese);
  const note =
    names.length === 1
      ? m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersYet)
      : m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersYetSeveral);
  const roles = (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      {read.roles.map((role) => {
        const picked = picks[role.role] ?? { everyone: false, people: [] };
        // Someone found by typing joins the names, so what was picked is always in sight.
        const shown = read.team.filter((one, at) => at < NAMES || picked.people.includes(one.id));
        const rest = read.team.filter((one) => !shown.includes(one));
        const pick = (person: string | null) =>
          setPicks((was) => avalonPickRole(was, role.role, person));
        const lacks = avalonPickNeeds(read, role, picks);
        return (
          <section
            key={role.role}
            aria-label={role.name}
            className="flex flex-col gap-2.5 border-t border-border/70 pt-4"
          >
            <h4 className="text-sm font-semibold text-foreground">{role.name}</h4>
            <EngineRoleSays role={role} />
            <div className="flex flex-wrap gap-2">
              <Toggle
                variant="choice"
                size="sm"
                pressed={picked.everyone}
                disabled={blocked}
                aria-label={gt`Everyone: ${{ role: role.name }}`}
                onPressedChange={() => pick(null)}
              >
                <UsersIcon />
                {gt`Everyone`}
              </Toggle>
              {shown.map((one) => (
                <Toggle
                  key={one.id}
                  variant="choice"
                  size="sm"
                  pressed={picked.everyone || picked.people.includes(one.id)}
                  disabled={blocked || picked.everyone}
                  aria-label={gt`${{ name: one.name }}: ${{ role: role.name }}`}
                  onPressedChange={() => pick(one.id)}
                >
                  <span className="max-w-40 truncate">{one.name}</span>
                </Toggle>
              ))}
              {rest.length === 0 ? null : (
                <AvalonPeoplePickerButton
                  choices={avalonPeoplePickerChoices(
                    rest.map((one) => ({ who: principal(one.id), name: one.name })),
                  )}
                  me={null}
                  searchLabel={gt`Search people`}
                  onPick={(row) => {
                    const who = rest.find(
                      (one) => avalonWorkPrincipalKey(principal(one.id)) === row.key,
                    );
                    if (who !== undefined) pick(who.id);
                  }}
                  trigger={
                    <Button size="sm" variant="ghost" disabled={blocked || picked.everyone}>
                      <PlusIcon />
                      {gt`Someone else`}
                    </Button>
                  }
                />
              )}
            </div>
            <EngineRoleNeeds
              needs={lacks.map((one) => one.need)}
              name={avalonPickedNames(read, lacks[0]?.who ?? [], locale, resolve)}
              picks={needPicks}
              disabled={blocked}
              onPick={(space, one) => setNeedPicks((was) => ({ ...was, [space]: one }))}
            />
          </section>
        );
      })}
    </>
  );
  const now = (
    <Button
      size="sm"
      disabled={blocked || changes.length === 0}
      aria-busy={busy}
      onClick={() => void give()}
    >
      {gt({ context: "button, lets the picked people open a Space" })`Give access`}
    </Button>
  );
  const later = (
    <Button size="sm" variant="outline" disabled={busy} onClick={props.onDone}>
      {m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersForNow)}
    </Button>
  );
  return (
    <SpaceSurface className="flex flex-col gap-4 px-4 py-4 sm:px-5" data-engine-ask-people>
      <div className="flex flex-col gap-1">
        <SpaceHeading title={title} />
        <p className="text-pretty text-sm text-muted-foreground">{note}</p>
      </div>
      {roles}
      <AvalonCardPresses
        row="access"
        className="flex flex-wrap gap-2 border-t border-border/70 pt-4"
      >
        {now}
        {later}
      </AvalonCardPresses>
    </SpaceSurface>
  );
}
