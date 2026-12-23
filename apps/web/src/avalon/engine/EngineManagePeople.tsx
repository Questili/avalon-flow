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
import { useGT, useLocale } from "gt-react";
import { ChevronRightIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonAvatar } from "../AvalonAvatar";
import { AvalonConfirm } from "../AvalonConfirm";
import { AvalonPeoplePickerButton } from "../AvalonPeoplePicker";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { ManageGap, ManageNotice } from "./engineManageParts";
import { useAvalonEnginePeople } from "./avalonEngineGovernHooks";

type Someone = AvalonEnginePeople["team"][number];
interface Asking {
  /** What the owner was reading when they tapped: the host refuses if it has moved on. */
  readonly read: AvalonEnginePeople;
  readonly role: AvalonEngineRole;
  readonly who: Someone;
  readonly has: boolean;
}
const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Who can open a Space, a role at a time: what it lets them do, who has it, give it, take it. */
export function EngineManagePeople(
  props: EngineManagePartProps & {
    /** The Spaces inside this one. Each keeps its own people. */
    readonly inside: ReadonlyArray<{ readonly space: string; readonly name: string }>;
    readonly onInside: (space: string) => void;
  },
) {
  const { target, space, online } = props;
  const gt = useGT();
  const locale = useLocale();
  const { people, refresh, may, busy, problem, setRole } = useAvalonEnginePeople(
    target,
    space.space,
  );
  const [asking, setAsking] = useState<Asking | null>(null);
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
            <PersonRow key={one.id} who={one} />
          ))}
        </ul>
      </section>
      {read.roles.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {props.inside.length === 0
            ? gt`This Space has no roles, so only owners can open it. Ask for one to be added to share it.`
            : gt`Only owners see its first page. The Spaces inside it each have their own people.`}
        </p>
      ) : (
        read.roles.map((role) => {
          const left = read.team.filter((one) => !role.people.some((had) => had.id === one.id));
          return (
            <section key={role.role} className="flex flex-col gap-2" data-engine-role={role.role}>
              <SpaceHeading title={role.name} count={role.people.length || null} />
              <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5">
                <RoleSays role={role} />
                {role.people.length === 0 ? (
                  <p className="text-sm text-foreground">{gt`Nobody has this yet.`}</p>
                ) : (
                  <ul className="flex flex-col">
                    {role.people.map((one) => {
                      const day = formatAvalonWhen(one.at, "date", { zone: props.zone, locale });
                      return (
                        <PersonRow
                          key={one.id}
                          who={one}
                          line={gt`Given by ${{ name: one.by.name }}, ${{ day }}`}
                        >
                          <Button
                            size="icon-sm"
                            variant="ghost-muted"
                            disabled={blocked}
                            aria-label={gt`Take ${{ role: role.name }} away from ${{ name: one.name }}`}
                            onClick={() => setAsking({ read, role, who: one, has: false })}
                          >
                            <XIcon />
                          </Button>
                        </PersonRow>
                      );
                    })}
                  </ul>
                )}
                {left.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {read.team.length === 0
                      ? gt`Everyone in the company is an owner. Invite someone from Team first.`
                      : gt`Everyone on the team has this.`}
                  </p>
                ) : (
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
                      if (who !== undefined) setAsking({ read, role, who, has: true });
                    }}
                    trigger={
                      <Button
                        size="sm"
                        variant="outline"
                        className="self-start"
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
              </SpaceSurface>
            </section>
          );
        })
      )}
      {props.inside.length === 0 ? null : (
        <section className="flex flex-col gap-2">
          <SpaceHeading title={gt`Inside it`} />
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
        ask={
          asking === null
            ? null
            : asking.has
              ? {
                  title: gt`Give ${{ name: asking.who.name }} the role ${{ role: asking.role.name }}?`,
                  detail: gt`In ${{ space: space.name }}, this role:`,
                  action: gt({ context: "button, gives someone a role" })`Give role`,
                }
              : {
                  title: gt`Take ${{ role: asking.role.name }} away from ${{ name: asking.who.name }}?`,
                  detail: gt`They stop seeing what it showed them at once. What they added stays, and you can give it back.`,
                  action: gt({ context: "button, takes a role away" })`Take away`,
                  destructive: true,
                }
        }
        onConfirm={() => {
          if (asking === null) return;
          const { read: seen, role, who, has } = asking;
          void setRole(seen, { role: role.role, person: who.id, has });
        }}
        onClose={() => setAsking(null)}
      >
        {asking?.has === true ? <RoleSays role={asking.role} /> : null}
      </AvalonConfirm>
    </>
  );
}

function RoleSays(props: { readonly role: AvalonEngineRole }) {
  return (
    <ul className="flex list-disc flex-col gap-1 ps-4 text-start text-sm text-muted-foreground marker:text-muted-foreground/60">
      {props.role.says.map((line) => (
        <li key={line} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
}

function PersonRow(props: {
  readonly who: Someone;
  readonly line?: string;
  readonly children?: React.ReactNode;
}) {
  const { who } = props;
  return (
    <li className="flex min-h-11 min-w-0 items-center gap-2.5">
      <AvalonAvatar avatar={avalonWorkAvatar(principal(who.id))} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{who.name}</span>
        {props.line === undefined ? null : (
          <span className="truncate text-xs text-muted-foreground">{props.line}</span>
        )}
      </span>
      {props.children}
    </li>
  );
}
