import {
  avalonNeedChanges,
  avalonNeedSays,
  avalonRoleCandidates,
  avalonRoleChanges,
  avalonRoleIsEveryones,
  avalonRoleNeeds,
  avalonRoleOnlyIn,
  type AvalonNeedPicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import {
  avalonWorkAvatar,
  avalonWorkPrincipalKey,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  formatAvalonWhen,
  AvalonPersonId,
  type AvalonEnginePeople,
  type AvalonEngineRole,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon, PlusIcon, UsersIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonAvatar } from "../AvalonAvatar";
import { AvalonConfirm } from "../AvalonConfirm";
import { AvalonPeoplePickerButton } from "../AvalonPeoplePicker";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { useAvalonEnginePeople } from "./avalonEngineGovernHooks";

type Someone = AvalonEnginePeople["team"][number];
interface Asking {
  /** What the owner was reading when they tapped: the host refuses if it has moved on. */
  readonly read: AvalonEnginePeople;
  readonly role: AvalonEngineRole;
  /** Null for everyone on the team. */
  readonly who: Someone | null;
  readonly has: boolean;
  /** They have it already, and get only what it needs to show them something. */
  readonly fix?: boolean;
}
type Given = NonNullable<AvalonEngineRole["everyone"]>;
const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Who can open a Space, a role at a time: what it lets them do, who has it, give it, take it. */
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
  const [asking, setAsking] = useState<Asking | null>(null);
  const [needPicks, setNeedPicks] = useState<AvalonNeedPicks>({});
  const ask = (next: Asking) => {
    setNeedPicks({});
    setAsking(next);
  };
  const needs = asking?.has === true ? avalonRoleNeeds(asking.role, asking.who?.id ?? null) : [];
  const given = avalonNeedChanges(needs, needPicks, asking?.who?.id ?? null);
  const words = ({ role, who, has, fix }: Asking) => {
    if (fix === true)
      return {
        title:
          who === null
            ? gt`Give everyone what ${{ role: role.name }} needs?`
            : gt`Give ${{ name: who.name }} what ${{ role: role.name }} needs?`,
        detail:
          who === null
            ? gt`Everyone keeps ${{ role: role.name }} and gets this as well:`
            : gt`They keep ${{ role: role.name }} and get this as well:`,
        action: gt({ context: "button, gives someone a role" })`Give role`,
      };
    if (has)
      return {
        title:
          who === null
            ? gt`Give everyone the role ${{ role: role.name }}?`
            : gt`Give ${{ name: who.name }} the role ${{ role: role.name }}?`,
        detail:
          who === null
            ? gt`Everyone on the team now, and whoever joins later. Agents and guests don't get it. In ${{ space: space.name }}, this role:`
            : gt`In ${{ space: space.name }}, this role:`,
        action:
          given.length === 0
            ? gt({ context: "button, gives someone a role" })`Give role`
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
        ? gt`Only those given it by name keep it. The others stop seeing what it showed them at once. What they added stays.`
        : who !== null && role.everyone !== undefined
          ? gt`They still have it, because everyone does.`
          : gt`They stop seeing what it showed them at once. What they added stays, and you can give it back.`,
      action: gt({ context: "button, takes a role away" })`Take away`,
      destructive: true,
    };
  };
  if (people._tag !== "ready")
    return <ManageGap target={target} state={people} online={online} onRetry={refresh} />;
  const read = people.value;
  const blocked = busy || !online || !may;
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      <section className="flex flex-col gap-2">
        <SpaceHeading title={gt`Owners`} />
        <p className="text-sm text-muted-foreground">{gt`They see and do everything here.`}</p>
        <ul className="flex flex-col">
          {read.owners.map((one) => (
            <PersonRow key={one.id} who={one} name={one.name} />
          ))}
        </ul>
      </section>
      {read.roles.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {props.inside.length === 0
            ? gt`This Space has no roles, so only owners can open it. Ask for one to be added to share it.`
            : gt`Only owners can open it, and none of the Spaces inside it has a role to give.`}
        </p>
      ) : (
        read.roles.map((role) => {
          const left = avalonRoleCandidates(read, role);
          const all = avalonRoleIsEveryones(role);
          /** Who has it and sees nothing by it, because of what they can't open elsewhere. */
          const short = [...(role.everyone === undefined ? [] : [null]), ...role.people].flatMap(
            (who) => avalonRoleNeeds(role, who?.id ?? null).map((need) => ({ who, need })),
          );
          const line = (given: Given) => {
            const day = formatAvalonWhen(given.at, "date", { zone: props.zone, locale });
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
                {role.everyone === undefined && role.people.length === 0 ? (
                  <p className="text-sm text-foreground">{gt`Nobody has this yet.`}</p>
                ) : (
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
                )}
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
                        {gt`Let them see it`}
                      </Button>
                    )}
                  </div>
                ))}
                {all ? (
                  <p className="text-pretty text-xs text-muted-foreground">
                    {gt`Whoever joins the team gets this too. Agents and guests don't.`}
                  </p>
                ) : read.team.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {gt`Everyone in the company is an owner. Invite someone from Team first.`}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={blocked}
                      aria-label={gt`Give ${{ role: role.name }} to everyone`}
                      onClick={() => ask({ read, role, who: null, has: true })}
                    >
                      <UsersIcon />
                      {gt`Give to everyone`}
                    </Button>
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
                          if (who !== undefined) ask({ read, role, who, has: true });
                        }}
                        trigger={
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={blocked}
                            aria-busy={busy}
                            aria-label={gt`Give ${{ role: role.name }} to someone`}
                          >
                            <PlusIcon />
                            {gt`Give to someone`}
                          </Button>
                        }
                      />
                    )}
                  </div>
                )}
              </SpaceSurface>
            </section>
          );
        })
      )}
      {props.inside.length === 0 ? null : (
        <section className="flex flex-col gap-2">
          <SpaceHeading title={gt`One Space at a time`} />
          <div className="flex flex-wrap gap-2">
            {props.inside.map((one) => (
              <Button
                key={one.space}
                size="sm"
                variant="outline"
                aria-label={gt`Who can open ${{ space: one.name }}`}
                onClick={() => props.onInside(one.space)}
              >
                {one.name}
                <ChevronRightIcon className="rtl:-scale-x-100" />
              </Button>
            ))}
          </div>
        </section>
      )}
      <AvalonConfirm
        ask={asking === null ? null : words(asking)}
        onConfirm={() => {
          if (asking === null) return;
          const { read: seen, role, who, has, fix } = asking;
          const person = who?.id ?? null;
          const changes = [...(fix === true ? [] : avalonRoleChanges(role, person, has)), ...given];
          void setRoles(seen, changes);
        }}
        onClose={() => setAsking(null)}
        notReady={asking?.fix === true && given.length === 0}
      >
        {asking?.has !== true ? null : (
          <div className="flex flex-col gap-3">
            {asking.fix === true ? null : <EngineRoleSays role={asking.role} whole />}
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
