import {
  kinRoleCandidates,
  kinRoleIsEveryones,
  kinRoleOnlyIn,
} from "@t3tools/client-runtime/kin/engine/rolePeople";
import { kinWorkAvatar, kinWorkPrincipalKey } from "@t3tools/client-runtime/kin/kinWork";
import { kinPeoplePickerChoices } from "@t3tools/client-runtime/kin/kinWorkList";
import {
  formatKinWhen,
  KinPersonId,
  type KinEnginePeople,
  type KinEngineRole,
  type KinEngineRoleChange,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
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
import { KinAvatar } from "../../components/KinAvatar";
import { KinPeoplePicker } from "../../components/KinPeoplePicker";
import { kinHaptics } from "../../kinHaptics";
import type { KinWorkTarget } from "../../state/useKinWork";
import { engineLocale } from "../enginePage";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked } from "./governState";
import type { useKinEnginePeople } from "./useKinEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

type Someone = KinEnginePeople["team"][number];
type Given = NonNullable<KinEngineRole["everyone"]>;
interface Picking {
  /** Snapshot the owner read; the host refuses if the Space's version changed meanwhile. */
  readonly read: KinEnginePeople;
  readonly role: KinEngineRole;
  /** Chosen person awaiting confirmation inside the sheet (avoids Dialog-over-FormSheet races). */
  readonly chosen: Someone | null;
}

const principal = (id: string) => ({ _tag: "person" as const, personId: KinPersonId.make(id) });

/** Who can open a Space, a role at a time: what it lets them do, who has it, give it, take it. */
export function EngineGovernPeople(props: {
  readonly target: KinWorkTarget;
  readonly spaceName: string;
  readonly zone: string | null;
  readonly online: boolean;
  readonly state: ReturnType<typeof useKinEnginePeople>;
  /** The Spaces inside this one. A role given here is given in each that has it. */
  readonly parts: ReadonlyArray<{ readonly space: string; readonly name: string }>;
  readonly onPart: (part: { readonly space: string; readonly name: string }) => void;
  readonly onProblem: () => void;
}) {
  const { target, spaceName, online, state } = props;
  const { people, refresh, may, busy, problem, clear, setRoles } = state;
  const gt = useGT();
  const locale = useLocale();
  const [picking, setPicking] = useState<Picking | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [pendingRole, setPendingRole] = useState<string | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const read = people.value;
  const blocked = governBlocked({ online, may, busy });
  const runChange = async (seen: KinEnginePeople, change: KinEngineRoleChange) => {
    if (busy) return false;
    setPendingRole(change.role);
    const ok = await setRoles(seen, [change]);
    setPendingRole(null);
    if (ok) kinHaptics.success();
    else {
      kinHaptics.error();
      props.onProblem();
    }
    return ok;
  };

  const confirmGive = async (seen: KinEnginePeople, role: KinEngineRole, who: Someone) => {
    await runChange(seen, { role: role.role, person: who.id, has: true });
    setSheetOpen(false);
  };

  const askEveryone = (seen: KinEnginePeople, role: KinEngineRole) => {
    clear();
    void Dialog.confirm({
      title: gt`Give everyone the role ${{ role: role.name }}?`,
      message: gt`Everyone on the team now, and whoever joins later. Agents and guests don't get it.`,
      confirmText: gt({ context: "button, gives someone a role" })`Give role`,
      onConfirm: () => void runChange(seen, { role: role.role, person: null, has: true }),
    });
  };

  /** `who` is null for everyone on the team. */
  const askTake = (seen: KinEnginePeople, role: KinEngineRole, who: Someone | null) => {
    void Dialog.confirm({
      title:
        who === null
          ? gt`Take ${{ role: role.name }} away from everyone?`
          : gt`Take ${{ role: role.name }} away from ${{ name: who.name }}?`,
      message:
        who === null && role.people.length > 0
          ? gt`Only those given it by name keep it. The others stop seeing what it showed them at once. What they added stays.`
          : who !== null && role.everyone !== undefined
            ? gt`They still have it, because everyone does.`
            : gt`They stop seeing what it showed them at once. What they added stays, and you can give it back.`,
      confirmText: gt({ context: "button, takes a role away" })`Take away`,
      destructive: true,
      onConfirm: () =>
        void runChange(seen, { role: role.role, person: who?.id ?? null, has: false }),
    });
  };

  const pickLeft = picking === null ? [] : kinRoleCandidates(picking.read, picking.role);

  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      <ListSection title={gt`Owners`} footer={gt`They see and do everything here.`}>
        {read.owners.map((one) => (
          <ListRowLayout
            key={one.id}
            leading={<KinAvatar avatar={kinWorkAvatar(principal(one.id))} size="small" />}
            label={one.name}
          />
        ))}
      </ListSection>
      {read.roles.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.parts.length === 0
            ? gt`This Space has no roles, so only owners can open it. Ask for one to be added to share it.`
            : gt`Only owners can open it, and none of the Spaces inside it has a role to give.`}
        </Text>
      ) : (
        read.roles.map((role) => {
          const left = kinRoleCandidates(read, role);
          const all = kinRoleIsEveryones(role);
          const footer = all
            ? gt`Whoever joins the team gets this too. Agents and guests don't.`
            : read.team.length === 0
              ? gt`Everyone in the company is an owner. Invite someone from Team first.`
              : undefined;
          const line = (given: Given) => {
            const day = formatKinWhen(given.at, "date", {
              zone: props.zone ?? undefined,
              locale: engineLocale(locale),
            });
            const said = gt`Given by ${{ name: given.by.name }}, ${{ day }}`;
            return given.only === undefined
              ? said
              : gt`${{ said }}. Only in ${{ spaces: kinRoleOnlyIn(role, given.only).join(", ") }}.`;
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
                <ListRowLayout label={gt`Nobody has this yet.`} disabled />
              ) : (
                role.people.map((one) => (
                  <ListRowLayout
                    key={one.id}
                    leading={<KinAvatar avatar={kinWorkAvatar(principal(one.id))} size="small" />}
                    label={one.name}
                    description={line(one)}
                    accessory={take(
                      one,
                      gt`Take ${{ role: role.name }} away from ${{ name: one.name }}`,
                    )}
                  />
                ))
              )}
              {all || read.team.length === 0 ? null : (
                <ListActionRow
                  icon="person.2"
                  tone="accent"
                  label={gt`Give to everyone`}
                  accessibilityLabel={gt`Give ${{ role: role.name }} to everyone`}
                  disabled={blocked}
                  onPress={() => askEveryone(read, role)}
                />
              )}
              {left.length === 0 ? null : (
                <ListActionRow
                  icon="plus"
                  tone="accent"
                  label={gt`Give to someone`}
                  accessibilityLabel={gt`Give ${{ role: role.name }} to someone`}
                  disabled={blocked}
                  loading={busy && pendingRole === role.role}
                  onPress={() => {
                    clear();
                    setSheetOpen(true);
                    setPicking({ read, role, chosen: null });
                  }}
                />
              )}
            </ListSection>
          );
        })
      )}
      {props.parts.length === 0 ? null : (
        <ListSection title={gt`One Space at a time`}>
          {props.parts.map((part) => (
            <ListRow key={part.space} label={part.name} onPress={() => props.onPart(part)} />
          ))}
        </ListSection>
      )}
      {picking === null ? null : (
        <Sheet
          title={
            picking.chosen === null
              ? gt`Give ${{ role: picking.role.name }}`
              : gt`Give ${{ name: picking.chosen.name }} ${{ role: picking.role.name }}?`
          }
          open={sheetOpen}
          onClose={() => {
            setPicking(null);
            setSheetOpen(true);
          }}
          dismissDisabled={busy}
        >
          <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
            {picking.chosen === null ? (
              <View className="gap-5">
                <ListSection title={gt`In ${{ space: spaceName }}, this role:`}>
                  <EngineRoleSays role={picking.role} whole />
                </ListSection>
                <KinPeoplePicker
                  choices={kinPeoplePickerChoices(
                    pickLeft.map((one) => ({ who: principal(one.id), name: one.name })),
                  )}
                  me={null}
                  agentLine={null}
                  picked={[]}
                  disabled={blocked}
                  onPress={(row) => {
                    const who = pickLeft.find(
                      (one) => kinWorkPrincipalKey(principal(one.id)) === row.key,
                    );
                    if (who !== undefined) setPicking({ ...picking, chosen: who });
                  }}
                />
              </View>
            ) : (
              <View className="gap-5">
                <ListSection title={gt`In ${{ space: spaceName }}, this role:`}>
                  <ListRowLayout
                    leading={
                      <KinAvatar
                        avatar={kinWorkAvatar(principal(picking.chosen.id))}
                        size="small"
                      />
                    }
                    label={picking.chosen.name}
                    description={picking.role.name}
                  />
                  <EngineRoleSays role={picking.role} whole />
                </ListSection>
                <View className="gap-3">
                  <Button
                    fullWidth
                    tone="primary"
                    label={gt({ context: "button, gives someone a role" })`Give role`}
                    disabled={blocked}
                    loading={busy}
                    onPress={() => void confirmGive(picking.read, picking.role, picking.chosen!)}
                  />
                  <Button
                    fullWidth
                    tone="secondary"
                    label={gt`Pick someone else`}
                    disabled={busy}
                    onPress={() => setPicking({ ...picking, chosen: null })}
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
