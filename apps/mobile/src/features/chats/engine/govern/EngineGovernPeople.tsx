import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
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
import type {
  AvalonEnginePeople,
  AvalonEngineRole,
  AvalonEngineRoleChange,
} from "@t3tools/contracts/avalonEngine";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { IconButton } from "../../../../components/ui/IconButton";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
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
  /**
   * Who is about to get what, confirmed inside the sheet (avoids Dialog-over-FormSheet races); null
   * while an owner looks for someone. Null `who` is everyone. `fix` is for those who have the role
   * and get only what it needs to show them something.
   */
  readonly chosen: {
    readonly who: Someone | null;
    /** Null until an owner picks one, where none is clearly the one to give. */
    readonly role: AvalonEngineRole | null;
    readonly fix?: boolean;
  } | null;
  readonly needPicks: AvalonNeedPicks;
}

const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Who can open a Space, as what, and letting someone in: the role they ordinarily get is chosen. */
export function EngineGovernPeople(props: {
  readonly target: AvalonWorkTarget;
  readonly spaceName: string;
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

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const read = people.value;
  const blocked = governBlocked({ online, may, busy });
  const runChange = async (
    seen: AvalonEnginePeople,
    changes: ReadonlyArray<AvalonEngineRoleChange>,
  ) => {
    if (busy) return false;
    const ok = await setRoles(seen, changes);
    if (ok) avalonHaptics.success();
    else {
      avalonHaptics.error();
      props.onProblem();
    }
    return ok;
  };

  const openGive = (chosen: Picking["chosen"]) => {
    clear();
    setSheetOpen(true);
    setPicking({ read, chosen, needPicks: {} });
  };
  const usualFor = (seen: AvalonEnginePeople, who: Someone | null): Picking["chosen"] => ({
    who,
    role: avalonRoleChosen(seen, who?.id ?? null),
  });
  const chosen = picking?.chosen ?? null;
  const person = chosen?.who?.id ?? null;
  const role = chosen?.role ?? null;
  const needs = role === null ? [] : avalonRoleNeeds(role, person);
  const besides = avalonNeedChanges(needs, picking?.needPicks ?? {}, person);
  const confirmGive = async (seen: AvalonEnginePeople) => {
    if (role === null) return;
    await runChange(seen, [
      ...(chosen?.fix === true ? [] : avalonRoleChanges(role, person, true)),
      ...besides,
    ]);
    setSheetOpen(false);
  };
  const giveLabel = () => {
    if (chosen?.fix === true) return gt({ context: "button, gives someone a role" })`Give role`;
    if (besides.length === 0) return m(AVALON_ENGINE_MANAGE_COPY.letIn);
    return besides.length === 1
      ? gt({ context: "button, gives someone two roles" })`Give both`
      : gt({ context: "button, gives someone several roles" })`Give all`;
  };
  const giveTitle = () => {
    if (picking === null || chosen === null) return m(AVALON_ENGINE_MANAGE_COPY.letSomeoneIn);
    const { who, fix } = chosen;
    if (role !== null && fix === true)
      return who === null
        ? m(AVALON_ENGINE_MANAGE_COPY.giveEveryoneNeeds(role.name))
        : gt`Give ${{ name: who.name }} what ${{ role: role.name }} needs?`;
    if (who === null) return m(AVALON_ENGINE_MANAGE_COPY.letEveryoneOpen(spaceName));
    return m(
      avalonHasRole(picking.read, who.id)
        ? AVALON_ENGINE_MANAGE_COPY.letThemDoMore(who.name, spaceName)
        : AVALON_ENGINE_MANAGE_COPY.letThemOpen(who.name, spaceName),
    );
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
      onConfirm: () => void runChange(seen, avalonRoleChanges(role, who?.id ?? null, false)),
    });
  };

  const left = avalonPeopleLeft(read);
  const pickLeft = picking === null ? [] : avalonPeopleLeft(picking.read);
  const choices = picking === null || chosen === null ? [] : avalonRolesLeft(picking.read, person);

  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      {read.roles.length === 0 ? null : read.team.length === 0 ? (
        <ListSection footer={m(AVALON_ENGINE_MANAGE_COPY.allOwners)}>
          {mayInvite ? (
            <ListActionRow
              icon="person.badge.plus"
              tone="accent"
              label={m(AVALON_ENGINE_MANAGE_COPY.addTeammate)}
              onPress={() => navigation.navigate("AvalonInvite", target)}
            />
          ) : null}
        </ListSection>
      ) : left.length === 0 && avalonRolesLeft(read, null).length === 0 ? null : (
        <ListSection>
          {left.length === 0 ? null : (
            <ListActionRow
              icon="plus"
              tone="accent"
              label={m(AVALON_ENGINE_MANAGE_COPY.letSomeoneIn)}
              disabled={blocked}
              onPress={() => openGive(null)}
            />
          )}
          {avalonRolesLeft(read, null).length === 0 ? null : (
            <ListActionRow
              icon="person.2"
              tone="accent"
              label={m(AVALON_ENGINE_MANAGE_COPY.letEveryoneIn)}
              disabled={blocked}
              onPress={() => openGive(usualFor(read, null))}
            />
          )}
        </ListSection>
      )}
      {read.roles.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.parts.length === 0
            ? m(AVALON_ENGINE_MANAGE_COPY.noRoles)
            : m(AVALON_ENGINE_MANAGE_COPY.noRolesInside)}
        </Text>
      ) : (
        read.roles.map((role) => {
          // One nobody has is among the choices once someone is let in.
          if (role.everyone === undefined && role.people.length === 0) return null;
          const all = avalonRoleIsEveryones(role);
          /** Who has it and sees nothing by it, because of what they can't open elsewhere. */
          const short = [...(role.everyone === undefined ? [] : [null]), ...role.people].flatMap(
            (who) => avalonRoleNeeds(role, who?.id ?? null).map((need) => ({ who, need })),
          );
          const footer = all ? m(AVALON_ENGINE_MANAGE_COPY.joinersGetIt) : undefined;
          const line = (given: Given) => {
            const day = formatAvalonWhen(given.at, "date", {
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
              {role.people.map((one) => (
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
              ))}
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
                    onPress={() => openGive({ who, role, fix: true })}
                  />
                );
              })}
            </ListSection>
          );
        })
      )}
      <ListSection title={gt`Owners`} footer={m(AVALON_ENGINE_MANAGE_COPY.ownersSeeAll)}>
        {read.owners.map((one) => (
          <ListRowLayout
            key={one.id}
            leading={<AvalonAvatar avatar={avalonWorkAvatar(principal(one.id))} size="small" />}
            label={one.name}
          />
        ))}
      </ListSection>
      {props.parts.length === 0 ? null : (
        <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.oneSpaceAtATime)}>
          {props.parts.map((part) => (
            <ListRow key={part.space} label={part.name} onPress={() => props.onPart(part)} />
          ))}
        </ListSection>
      )}
      {picking === null ? null : (
        <Sheet
          title={giveTitle()}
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
            {chosen === null ? (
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
                  if (who !== undefined)
                    setPicking({ ...picking, chosen: usualFor(picking.read, who) });
                }}
              />
            ) : (
              <View className="gap-5">
                {chosen.fix === true ? null : (
                  <ListSection
                    {...(role === null ? { title: m(AVALON_ENGINE_MANAGE_COPY.chooseRole) } : {})}
                    {...(chosen.who === null
                      ? { footer: m(AVALON_ENGINE_MANAGE_COPY.joinersGetIt) }
                      : {})}
                  >
                    {choices.length < 2 && role !== null
                      ? null
                      : choices.map((one) => (
                          <ListChoiceRow
                            key={one.role}
                            label={one.name}
                            selected={one.role === role?.role}
                            disabled={blocked}
                            onPress={() =>
                              setPicking({
                                ...picking,
                                chosen: { who: chosen.who, role: one },
                                needPicks: {},
                              })
                            }
                          />
                        ))}
                    {role === null ? null : <EngineRoleSays key={role.role} role={role} />}
                  </ListSection>
                )}
                <EngineRoleNeeds
                  needs={needs}
                  name={chosen.who?.name ?? null}
                  picks={picking.needPicks}
                  disabled={blocked}
                  onPick={(space, role) =>
                    setPicking({ ...picking, needPicks: { ...picking.needPicks, [space]: role } })
                  }
                />
                <View className="gap-3">
                  <Button
                    fullWidth
                    tone="primary"
                    label={giveLabel()}
                    disabled={
                      blocked || role === null || (chosen.fix === true && besides.length === 0)
                    }
                    loading={busy}
                    onPress={() => void confirmGive(picking.read)}
                  />
                </View>
              </View>
            )}
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}
