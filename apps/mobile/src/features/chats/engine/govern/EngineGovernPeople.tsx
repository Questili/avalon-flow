import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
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
  type AvalonEngineRoleChange,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { IconButton } from "../../../../components/ui/IconButton";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListRow } from "../../../../components/ui/ListRow";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { AvalonAvatar } from "../../components/AvalonAvatar";
import { AvalonPeoplePicker } from "../../components/AvalonPeoplePicker";
import { avalonHaptics } from "../../avalonHaptics";
import { avalonClient } from "../../state/avalonClient";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked } from "./governState";
import type { useAvalonEnginePeople } from "./useAvalonEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

type Someone = AvalonEnginePeople["team"][number];
type Given = NonNullable<AvalonEngineRole["everyone"]>;
interface Picking {
  /** Snapshot the owner read; the host refuses if the Space's version changed meanwhile. */
  readonly read: AvalonEnginePeople;
  readonly role: AvalonEngineRole;
  /**
   * Who is about to get it, confirmed inside the sheet (avoids Dialog-over-FormSheet races). Null
   * `who` is everyone. `fix` is for those who have it and get only what it needs to show them something.
   */
  readonly chosen: { readonly who: Someone | null; readonly fix?: boolean } | null;
  readonly needPicks: AvalonNeedPicks;
}

const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Who can open a Space, a role at a time: what it lets them do, who has it, give it, take it. */
export function EngineGovernPeople(props: {
  readonly target: AvalonWorkTarget;
  readonly spaceName: string;
  readonly zone: string | null;
  readonly online: boolean;
  readonly state: ReturnType<typeof useAvalonEnginePeople>;
  /** The Spaces inside this one. A role given here is given in each that has it. */
  readonly parts: ReadonlyArray<{ readonly space: string; readonly name: string }>;
  readonly onPart: (part: { readonly space: string; readonly name: string }) => void;
  readonly onProblem: () => void;
}) {
  const { target, spaceName, online, state } = props;
  const { people, refresh, may, busy, problem, clear, setRoles } = state;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const mayInvite = useAtomValue(avalonClient.inviteCreate.permissionAtom(target.environmentId));
  const [picking, setPicking] = useState<Picking | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [pendingRole, setPendingRole] = useState<string | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const read = people.value;
  const blocked = governBlocked({ online, may, busy });
  const runChange = async (
    seen: AvalonEnginePeople,
    role: AvalonEngineRole,
    changes: ReadonlyArray<AvalonEngineRoleChange>,
  ) => {
    if (busy) return false;
    setPendingRole(role.role);
    const ok = await setRoles(seen, changes);
    setPendingRole(null);
    if (ok) avalonHaptics.success();
    else {
      avalonHaptics.error();
      props.onProblem();
    }
    return ok;
  };

  const openGive = (role: AvalonEngineRole, chosen: Picking["chosen"]) => {
    clear();
    setSheetOpen(true);
    setPicking({ read, role, chosen, needPicks: {} });
  };
  const person = picking?.chosen?.who?.id ?? null;
  const needs =
    picking === null || picking.chosen === null ? [] : avalonRoleNeeds(picking.role, person);
  const besides = avalonNeedChanges(needs, picking?.needPicks ?? {}, person);
  const confirmGive = async ({ read: seen, role, chosen }: Picking) => {
    await runChange(seen, role, [
      ...(chosen?.fix === true ? [] : avalonRoleChanges(role, person, true)),
      ...besides,
    ]);
    setSheetOpen(false);
  };
  const giveLabel = ({ chosen }: Picking) => {
    if (chosen?.fix === true || besides.length === 0)
      return gt({ context: "button, gives someone a role" })`Give role`;
    return besides.length === 1
      ? gt({ context: "button, gives someone two roles" })`Give both`
      : gt({ context: "button, gives someone several roles" })`Give all`;
  };
  const giveTitle = ({ role, chosen }: Picking) => {
    if (chosen === null) return gt`Give ${{ role: role.name }}`;
    if (chosen.fix === true)
      return chosen.who === null
        ? m(AVALON_ENGINE_MANAGE_COPY.giveEveryoneNeeds(role.name))
        : gt`Give ${{ name: chosen.who.name }} what ${{ role: role.name }} needs?`;
    return chosen.who === null
      ? m(AVALON_ENGINE_MANAGE_COPY.giveEveryoneRole(role.name))
      : gt`Give ${{ name: chosen.who.name }} ${{ role: role.name }}?`;
  };

  /** `who` is null for everyone on the team. */
  const askTake = (seen: AvalonEnginePeople, role: AvalonEngineRole, who: Someone | null) => {
    void Dialog.confirm({
      title:
        who === null
          ? gt`Take ${{ role: role.name }} away from everyone?`
          : gt`Take ${{ role: role.name }} away from ${{ name: who.name }}?`,
      message:
        who === null && role.people.length > 0
          ? m(AVALON_ENGINE_MANAGE_COPY.takeFromEveryoneDetail)
          : who !== null && role.everyone !== undefined
            ? m(AVALON_ENGINE_MANAGE_COPY.stillHasIt)
            : m(AVALON_ENGINE_MANAGE_COPY.takeFromOneDetail),
      confirmText: gt({ context: "button, takes a role away" })`Take away`,
      destructive: true,
      onConfirm: () => void runChange(seen, role, avalonRoleChanges(role, who?.id ?? null, false)),
    });
  };

  const pickLeft = picking === null ? [] : avalonRoleCandidates(picking.read, picking.role);

  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      <ListSection title={gt`Owners`} footer={m(AVALON_ENGINE_MANAGE_COPY.ownersSeeAll)}>
        {read.owners.map((one) => (
          <ListRowLayout
            key={one.id}
            leading={<AvalonAvatar avatar={avalonWorkAvatar(principal(one.id))} size="small" />}
            label={one.name}
          />
        ))}
      </ListSection>
      {read.roles.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.parts.length === 0
            ? m(AVALON_ENGINE_MANAGE_COPY.noRoles)
            : m(AVALON_ENGINE_MANAGE_COPY.noRolesInside)}
        </Text>
      ) : (
        read.roles.map((role) => {
          const left = avalonRoleCandidates(read, role);
          const all = avalonRoleIsEveryones(role);
          /** Who has it and sees nothing by it, because of what they can't open elsewhere. */
          const short = [...(role.everyone === undefined ? [] : [null]), ...role.people].flatMap(
            (who) => avalonRoleNeeds(role, who?.id ?? null).map((need) => ({ who, need })),
          );
          const footer = all
            ? m(AVALON_ENGINE_MANAGE_COPY.joinersGetIt)
            : read.team.length === 0
              ? m(AVALON_ENGINE_MANAGE_COPY.allOwners)
              : undefined;
          const line = (given: Given) => {
            const day = formatAvalonWhen(given.at, "date", {
              zone: props.zone ?? undefined,
              locale: engineLocale(locale),
            });
            const said = gt`Given by ${{ name: given.by.name }}, ${{ day }}`;
            return given.only === undefined
              ? said
              : gt`${{ said }}. Only in ${{ spaces: avalonRoleOnlyIn(role, given.only).join(", ") }}.`;
          };
          const take = (who: Someone | null, label: string) => (
            <IconButton
              icon="xmark"
              accessibilityLabel={label}
              disabled={blocked}
              onPress={() => askTake(read, role, who)}
            />
          );
          return (
            <ListSection
              key={role.role}
              title={role.people.length > 0 ? `${role.name} · ${role.people.length}` : role.name}
              {...(footer === undefined ? {} : { footer })}
            >
              <EngineRoleSays role={role} />
              {role.everyone === undefined ? null : (
                <ListRowLayout
                  icon="person.2"
                  label={gt`Everyone`}
                  description={line(role.everyone)}
                  accessory={take(null, gt`Take ${{ role: role.name }} away from everyone`)}
                />
              )}
              {role.everyone === undefined && role.people.length === 0 ? (
                <ListRowLayout label={m(AVALON_ENGINE_MANAGE_COPY.nobodyHasThisYet)} disabled />
              ) : (
                role.people.map((one) => (
                  <ListRowLayout
                    key={one.id}
                    leading={
                      <AvalonAvatar avatar={avalonWorkAvatar(principal(one.id))} size="small" />
                    }
                    label={one.name}
                    description={line(one)}
                    accessory={take(
                      one,
                      gt`Take ${{ role: role.name }} away from ${{ name: one.name }}`,
                    )}
                  />
                ))
              )}
              {short.map(({ who, need }) => {
                const said = avalonNeedSays(need, who?.name ?? null, m);
                const key = `${need.follow}:${who?.id ?? ""}`;
                return need.roles.length === 0 ? (
                  <ListRowLayout key={key} icon="exclamationmark.triangle" label={said} />
                ) : (
                  <ListRow
                    key={key}
                    icon="exclamationmark.triangle"
                    label={said}
                    description={m(AVALON_ENGINE_MANAGE_COPY.letThemSeeIt)}
                    disabled={blocked}
                    onPress={() => openGive(role, { who, fix: true })}
                  />
                );
              })}
              {all || read.team.length === 0 ? null : (
                <ListActionRow
                  icon="person.2"
                  tone="accent"
                  label={m(AVALON_ENGINE_MANAGE_COPY.giveToEveryone)}
                  accessibilityLabel={gt`Give ${{ role: role.name }} to everyone`}
                  disabled={blocked}
                  onPress={() => openGive(role, { who: null })}
                />
              )}
              {all || read.team.length > 0 || !mayInvite ? null : (
                <ListActionRow
                  icon="person.badge.plus"
                  tone="accent"
                  label={m(AVALON_ENGINE_MANAGE_COPY.addTeammate)}
                  onPress={() => navigation.navigate("AvalonInvite", target)}
                />
              )}
              {left.length === 0 ? null : (
                <ListActionRow
                  icon="plus"
                  tone="accent"
                  label={m(AVALON_ENGINE_MANAGE_COPY.giveToSomeone)}
                  accessibilityLabel={gt`Give ${{ role: role.name }} to someone`}
                  disabled={blocked}
                  loading={busy && pendingRole === role.role}
                  onPress={() => openGive(role, null)}
                />
              )}
            </ListSection>
          );
        })
      )}
      {props.parts.length === 0 ? null : (
        <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.oneSpaceAtATime)}>
          {props.parts.map((part) => (
            <ListRow key={part.space} label={part.name} onPress={() => props.onPart(part)} />
          ))}
        </ListSection>
      )}
      {picking === null ? null : (
        <Sheet
          title={giveTitle(picking)}
          open={sheetOpen}
          onClose={() => {
            setPicking(null);
            setSheetOpen(true);
          }}
          dismissDisabled={busy}
        >
          <SheetScrollView
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="on-drag"
            contentContainerStyle={SHEET_CONTENT}
          >
            {picking.chosen === null ? (
              <AvalonPeoplePicker
                choices={avalonPeoplePickerChoices(
                  pickLeft.map((one) => ({ who: principal(one.id), name: one.name })),
                )}
                me={null}
                agentLine={null}
                picked={[]}
                disabled={blocked}
                onPress={(row) => {
                  const who = pickLeft.find(
                    (one) => avalonWorkPrincipalKey(principal(one.id)) === row.key,
                  );
                  if (who !== undefined) setPicking({ ...picking, chosen: { who } });
                }}
              />
            ) : (
              <View className="gap-5">
                <EngineRoleNeeds
                  needs={needs}
                  name={picking.chosen.who?.name ?? null}
                  picks={picking.needPicks}
                  disabled={blocked}
                  onPick={(space, role) =>
                    setPicking({ ...picking, needPicks: { ...picking.needPicks, [space]: role } })
                  }
                />
                {picking.chosen.fix === true ? null : (
                  <ListSection
                    title={gt`In ${{ space: spaceName }}, this role:`}
                    {...(picking.chosen.who === null
                      ? {
                          footer: m(AVALON_ENGINE_MANAGE_COPY.everyoneDetail),
                        }
                      : {})}
                  >
                    {picking.chosen.who === null ? (
                      <ListRowLayout
                        icon="person.2"
                        label={gt`Everyone`}
                        description={picking.role.name}
                      />
                    ) : (
                      <ListRowLayout
                        leading={
                          <AvalonAvatar
                            avatar={avalonWorkAvatar(principal(picking.chosen.who.id))}
                            size="small"
                          />
                        }
                        label={picking.chosen.who.name}
                        description={picking.role.name}
                      />
                    )}
                    <EngineRoleSays role={picking.role} whole />
                  </ListSection>
                )}
                <View className="gap-3">
                  <Button
                    fullWidth
                    tone="primary"
                    label={giveLabel(picking)}
                    disabled={blocked || (picking.chosen.fix === true && besides.length === 0)}
                    loading={busy}
                    onPress={() => void confirmGive(picking)}
                  />
                  {picking.chosen.who === null || picking.chosen.fix === true ? null : (
                    <Button
                      fullWidth
                      tone="secondary"
                      label={gt`Pick someone else`}
                      disabled={busy}
                      onPress={() => setPicking({ ...picking, chosen: null, needPicks: {} })}
                    />
                  )}
                </View>
              </View>
            )}
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}
