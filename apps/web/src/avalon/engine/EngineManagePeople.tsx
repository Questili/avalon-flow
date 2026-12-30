import { useAtomValue } from "@effect/atom-react";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonHasRole,
  avalonNeedChanges,
  avalonNeedSays,
  avalonPeopleLeft,
  avalonRoleChanges,
  avalonRoleChosen,
  avalonRoleIsEveryones,
  avalonRoleNeeds,
  avalonRoleOnlyIn,
  avalonRolesLeft,
  type AvalonNeedPicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import {
  avalonWorkAvatar,
  avalonWorkPrincipalKey,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEnginePeople, AvalonEngineRole } from "@t3tools/contracts/avalonEngine";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useRouter } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { PlusIcon, UsersIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Toggle } from "../../components/ui/toggle";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { AvalonAvatar } from "../AvalonAvatar";
import { avalonClient } from "../avalonClient";
import { AvalonConfirm } from "../AvalonConfirm";
import { AvalonPeoplePickerButton } from "../AvalonPeoplePicker";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { avalonTeamAddRequestAtom } from "../avalonTeamForm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageInside, ManageNotice } from "./engineManageParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { useAvalonEnginePeople } from "./avalonEngineGovernHooks";

type Someone = AvalonEnginePeople["team"][number];
interface Asking {
  /** What the owner was reading when they tapped: the host refuses if it has moved on. */
  readonly read: AvalonEnginePeople;
  /** Null until an owner picks one, where none is clearly the one to give. */
  readonly role: AvalonEngineRole | null;
  /** Null for everyone on the team. */
  readonly who: Someone | null;
  readonly has: boolean;
  /** They have it already, and get only what it needs to show them something. */
  readonly fix?: boolean;
}
type Given = NonNullable<AvalonEngineRole["everyone"]>;
const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Who can open a Space, as what, and letting someone in: the role they ordinarily get is chosen. */
export function EngineManagePeople(
  props: EngineManagePartProps & {
    /** The Spaces inside this one. A role given here is given in each that has it. */
    readonly inside: ReadonlyArray<{ readonly space: string; readonly name: string }>;
    readonly onInside: (space: string) => void;
  },
) {
  const { target, space, online } = props;
  const gt = useGT();
  const locale = useLocale();
  const { people, refresh, may, busy, problem, setRoles } = useAvalonEnginePeople(
    target,
    space.space,
  );
  const m = useMessages();
  const router = useRouter();
  const mayInvite = useAtomValue(
    avalonClient.inviteCreate.permissionAtom(props.target.environmentId),
  );
  const [asking, setAsking] = useState<Asking | null>(null);
  const [needPicks, setNeedPicks] = useState<AvalonNeedPicks>({});
  const ask = (next: Asking) => {
    setNeedPicks({});
    setAsking(next);
  };
  const needs =
    asking?.has === true && asking.role !== null
      ? avalonRoleNeeds(asking.role, asking.who?.id ?? null)
      : [];
  const given = avalonNeedChanges(needs, needPicks, asking?.who?.id ?? null);
  const words = ({ read, role, who, has, fix }: Asking) => {
    if (role !== null && fix === true)
      return {
        title:
          who === null
            ? m(AVALON_ENGINE_MANAGE_COPY.giveEveryoneNeeds(role.name))
            : gt`Give ${{ name: who.name }} what ${{ role: role.name }} needs?`,
        detail:
          who === null
            ? gt`Everyone keeps ${{ role: role.name }} and gets this as well:`
            : gt`They keep ${{ role: role.name }} and get this as well:`,
        action: gt({ context: "button, gives someone a role" })`Give role`,
      };
    if (role === null || has)
      return {
        title:
          who === null
            ? m(AVALON_ENGINE_MANAGE_COPY.letEveryoneOpen(space.name))
            : m(
                avalonHasRole(read, who.id)
                  ? AVALON_ENGINE_MANAGE_COPY.letThemDoMore(who.name, space.name)
                  : AVALON_ENGINE_MANAGE_COPY.letThemOpen(who.name, space.name),
              ),
        detail:
          role === null
            ? m(AVALON_ENGINE_MANAGE_COPY.chooseRole)
            : (role.glance ?? gt`In ${{ space: space.name }}, this role:`),
        action:
          given.length === 0
            ? m(AVALON_ENGINE_MANAGE_COPY.letIn)
            : given.length === 1
              ? gt({ context: "button, gives someone two roles" })`Give both`
              : gt({ context: "button, gives someone several roles" })`Give all`,
      };
    const still = who === null && role.people.length > 0;
    return {
      title:
        who === null
          ? gt`Take ${{ role: role.name }} away from everyone?`
          : gt`Take ${{ role: role.name }} away from ${{ name: who.name }}?`,
      detail: still
        ? m(AVALON_ENGINE_MANAGE_COPY.takeFromEveryoneDetail)
        : who !== null && role.everyone !== undefined
          ? m(AVALON_ENGINE_MANAGE_COPY.stillHasIt)
          : m(AVALON_ENGINE_MANAGE_COPY.takeFromOneDetail),
      action: gt({ context: "button, takes a role away" })`Take away`,
      destructive: true,
    };
  };
  if (people._tag !== "ready")
    return <ManageGap target={target} state={people} online={online} onRetry={refresh} />;
  const read = people.value;
  const blocked = busy || !online || !may;
  const left = avalonPeopleLeft(read);
  const letIn = (who: Someone | null) =>
    ask({ read, role: avalonRoleChosen(read, who?.id ?? null), who, has: true });
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      {read.roles.length === 0 ? null : read.team.length === 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className="text-sm text-muted-foreground">{m(AVALON_ENGINE_MANAGE_COPY.allOwners)}</p>
          {mayInvite ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                appAtomRegistry.set(avalonTeamAddRequestAtom, true);
                openAvalonSettings(router.history, "team");
              }}
            >
              {m(AVALON_ENGINE_MANAGE_COPY.addTeammate)}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {left.length === 0 ? null : (
            <AvalonPeoplePickerButton
              choices={avalonPeoplePickerChoices(
                left.map((one) => ({ who: principal(one.id), name: one.name })),
              )}
              me={null}
              agentLine={null}
              searchLabel={gt`Search people`}
              onPick={(row) => {
                const who = left.find(
                  (one) => avalonWorkPrincipalKey(principal(one.id)) === row.key,
                );
                if (who !== undefined) letIn(who);
              }}
              trigger={
                <Button
                  size="sm"
                  disabled={blocked}
                  aria-busy={busy}
                  // A picker's button isn't named by its words.
                  aria-label={m(AVALON_ENGINE_MANAGE_COPY.letSomeoneIn)}
                >
                  <PlusIcon />
                  {m(AVALON_ENGINE_MANAGE_COPY.letSomeoneIn)}
                </Button>
              }
            />
          )}
          {avalonRolesLeft(read, null).length === 0 ? null : (
            <Button size="sm" variant="outline" disabled={blocked} onClick={() => letIn(null)}>
              <UsersIcon />
              {m(AVALON_ENGINE_MANAGE_COPY.letEveryoneIn)}
            </Button>
          )}
        </div>
      )}
      {read.roles.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {props.inside.length === 0
            ? m(AVALON_ENGINE_MANAGE_COPY.noRoles)
            : m(AVALON_ENGINE_MANAGE_COPY.noRolesInside)}
        </p>
      ) : (
        read.roles.map((role) => {
          // One nobody has is among the choices once someone is let in.
          if (role.everyone === undefined && role.people.length === 0) return null;
          const all = avalonRoleIsEveryones(role);
          /** Who has it and sees nothing by it, because of what they can't open elsewhere. */
          const short = [...(role.everyone === undefined ? [] : [null]), ...role.people].flatMap(
            (who) => avalonRoleNeeds(role, who?.id ?? null).map((need) => ({ who, need })),
          );
          const line = (given: Given) => {
            const day = formatAvalonWhen(given.at, "date", { locale });
            const said = gt`Given by ${{ name: given.by.name }}, ${{ day }}`;
            return given.only === undefined
              ? said
              : gt`${{ said }}. Only in ${{ spaces: avalonRoleOnlyIn(role, given.only).join(", ") }}.`;
          };
          const take = (who: Someone | null, label: string) => (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              disabled={blocked}
              aria-label={label}
              onClick={() => ask({ read, role, who, has: false })}
            >
              <XIcon />
            </Button>
          );
          return (
            <section key={role.role} className="flex flex-col gap-2" data-engine-role={role.role}>
              <SpaceHeading title={role.name} count={role.people.length || null} />
              <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5">
                <EngineRoleSays role={role} />
                <ul className="flex flex-col border-t border-border/70 pt-1.5">
                  {role.everyone === undefined ? null : (
                    <PersonRow who={null} name={gt`Everyone`} line={line(role.everyone)}>
                      {take(null, gt`Take ${{ role: role.name }} away from everyone`)}
                    </PersonRow>
                  )}
                  {role.people.map((one) => (
                    <PersonRow key={one.id} who={one} name={one.name} line={line(one)}>
                      {take(one, gt`Take ${{ role: role.name }} away from ${{ name: one.name }}`)}
                    </PersonRow>
                  ))}
                </ul>
                {short.map(({ who, need }) => (
                  <div
                    key={`${need.follow}:${who?.id ?? ""}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
                  >
                    <p className="text-pretty text-sm text-warning-foreground">
                      {avalonNeedSays(need, who?.name ?? null, m)}
                    </p>
                    {need.roles.length === 0 ? null : (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={blocked}
                        onClick={() => ask({ read, role, who, has: true, fix: true })}
                      >
                        {m(AVALON_ENGINE_MANAGE_COPY.letThemSeeIt)}
                      </Button>
                    )}
                  </div>
                ))}
                {all ? (
                  <p className="text-pretty text-xs text-muted-foreground">
                    {m(AVALON_ENGINE_MANAGE_COPY.joinersGetIt)}
                  </p>
                ) : null}
              </SpaceSurface>
            </section>
          );
        })
      )}
      <section className="flex flex-col gap-2">
        <SpaceHeading title={gt`Owners`} />
        <p className="text-sm text-muted-foreground">{m(AVALON_ENGINE_MANAGE_COPY.ownersSeeAll)}</p>
        <ul className="flex flex-col">
          {read.owners.map((one) => (
            <PersonRow key={one.id} who={one} name={one.name} />
          ))}
        </ul>
      </section>
      <ManageInside
        inside={props.inside}
        label={(name) => gt`Who can open ${{ space: name }}`}
        onInside={props.onInside}
      />
      <AvalonConfirm
        ask={asking === null ? null : words(asking)}
        onConfirm={() => {
          if (asking === null || asking.role === null) return;
          const { read: seen, role, who, has, fix } = asking;
          const person = who?.id ?? null;
          const changes = [...(fix === true ? [] : avalonRoleChanges(role, person, has)), ...given];
          void setRoles(seen, changes);
        }}
        onClose={() => setAsking(null)}
        notReady={asking?.role === null || (asking?.fix === true && given.length === 0)}
      >
        {asking?.has !== true ? null : (
          <div className="flex flex-col gap-3 pt-2">
            {asking.fix === true ? null : (
              <>
                <RoleChoice
                  roles={avalonRolesLeft(asking.read, asking.who?.id ?? null)}
                  picked={asking.role}
                  disabled={blocked}
                  onPick={(role) => ask({ ...asking, role })}
                />
                {asking.role === null ? null : (
                  <EngineRoleSays
                    key={asking.role.role}
                    role={asking.role}
                    isSaid={asking.role.glance !== undefined}
                  />
                )}
                {asking.who === null ? (
                  <p className="text-pretty text-start text-xs text-muted-foreground">
                    {m(AVALON_ENGINE_MANAGE_COPY.joinersGetIt)}
                  </p>
                ) : null}
              </>
            )}
            <EngineRoleNeeds
              needs={needs}
              name={asking.who?.name ?? null}
              picks={needPicks}
              disabled={blocked}
              onPick={(space, role) => setNeedPicks((was) => ({ ...was, [space]: role }))}
            />
          </div>
        )}
      </AvalonConfirm>
    </>
  );
}

/** The roles they could be let in as. With only one, chosen already, there is nothing to choose. */
function RoleChoice(props: {
  readonly roles: ReadonlyArray<AvalonEngineRole>;
  readonly picked: AvalonEngineRole | null;
  readonly disabled: boolean;
  readonly onPick: (role: AvalonEngineRole) => void;
}) {
  const m = useMessages();
  const label = m(AVALON_ENGINE_MANAGE_COPY.as);
  if (props.roles.length < 2 && props.picked !== null) return null;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      {props.roles.map((role) => (
        <Toggle
          key={role.role}
          variant="choice"
          size="sm"
          pressed={role.role === props.picked?.role}
          disabled={props.disabled}
          onPressedChange={() => props.onPick(role)}
        >
          {role.name}
        </Toggle>
      ))}
    </div>
  );
}

function PersonRow(props: {
  /** Null for everyone on the team. */
  readonly who: Someone | null;
  readonly name: string;
  readonly line?: string;
  readonly children?: React.ReactNode;
}) {
  const { who } = props;
  return (
    <li className="flex min-h-11 min-w-0 items-center gap-2.5">
      {who === null ? (
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <UsersIcon className="size-3.5" aria-hidden />
        </span>
      ) : (
        <AvalonAvatar avatar={avalonWorkAvatar(principal(who.id))} size="sm" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{props.name}</span>
        {props.line === undefined ? null : (
          <span className="text-xs text-muted-foreground wrap-anywhere">{props.line}</span>
        )}
      </span>
      {props.children}
    </li>
  );
}
