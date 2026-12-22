import { kinWorkAvatar, kinWorkPrincipalKey } from "@t3tools/client-runtime/kin/kinWork";
import { kinPeoplePickerChoices } from "@t3tools/client-runtime/kin/kinWorkList";
import {
  formatKinWhen,
  KinPersonId,
  type KinEnginePeople,
  type KinEngineRole,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { IconButton } from "../../../../components/ui/IconButton";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { KinAvatar } from "../../components/KinAvatar";
import { KinPeoplePicker } from "../../components/KinPeoplePicker";
import { kinHaptics } from "../../kinHaptics";
import type { KinWorkTarget } from "../../state/useKinWork";
import { engineLocale } from "../enginePage";
import { GovernBullets, GovernGap, GovernNotice } from "./EngineGovernParts";
import { governBlocked, governBulletLines, governRoleCandidates } from "./governState";
import type { useKinEnginePeople } from "./useKinEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

type Someone = KinEnginePeople["team"][number];
interface Picking {
  /** Snapshot the owner read; the host refuses if the Space's version changed meanwhile. */
  readonly read: KinEnginePeople;
  readonly role: KinEngineRole;
}

const principal = (id: string) => ({ _tag: "person" as const, personId: KinPersonId.make(id) });

/** Who can open a Space, a role at a time: what it lets them do, who has it, give it, take it. */
export function EngineGovernPeople(props: {
  readonly target: KinWorkTarget;
  readonly spaceName: string;
  readonly zone: string | null;
  readonly online: boolean;
  readonly state: ReturnType<typeof useKinEnginePeople>;
  readonly onProblem: () => void;
}) {
  const { target, spaceName, online, state } = props;
  const { people, refresh, may, busy, problem, clear, setRole } = state;
  const gt = useGT();
  const locale = useLocale();
  const [picking, setPicking] = useState<Picking | null>(null);
  const [pendingRole, setPendingRole] = useState<string | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const read = people.value;
  const blocked = governBlocked({ online, may, busy });
  const runChange = async (
    seen: KinEnginePeople,
    change: { readonly role: string; readonly person: string; readonly has: boolean },
  ) => {
    setPendingRole(change.role);
    const ok = await setRole(seen, change);
    setPendingRole(null);
    if (ok) kinHaptics.success();
    else {
      kinHaptics.error();
      props.onProblem();
    }
  };

  const askGive = (seen: KinEnginePeople, role: KinEngineRole, who: Someone) => {
    void Dialog.confirm({
      title: gt`Give ${{ name: who.name }} the role ${{ role: role.name }}?`,
      message: governBulletLines(gt`In ${{ space: spaceName }}, this role:`, role.says),
      confirmText: gt({ context: "button, gives someone a role" })`Give role`,
      onConfirm: () => {
        setPicking(null);
        void runChange(seen, { role: role.role, person: who.id, has: true });
      },
    });
  };

  const askTake = (seen: KinEnginePeople, role: KinEngineRole, who: Someone) => {
    void Dialog.confirm({
      title: gt`Take ${{ role: role.name }} away from ${{ name: who.name }}?`,
      message: gt`They stop seeing what it showed them at once. What they added stays, and you can give it back.`,
      confirmText: gt({ context: "button, takes a role away" })`Take away`,
      destructive: true,
      onConfirm: () => void runChange(seen, { role: role.role, person: who.id, has: false }),
    });
  };

  const pickLeft = picking === null ? [] : governRoleCandidates(picking.read, picking.role);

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
        <ListSection>
          <ListRowLayout
            label={gt`Only owners can open this Space`}
            description={gt`This Space has no roles yet. Ask for one to be added to share it.`}
            disabled
          />
        </ListSection>
      ) : (
        read.roles.map((role) => {
          const left = governRoleCandidates(read, role);
          const footer =
            left.length > 0
              ? undefined
              : read.team.length === 0
                ? gt`Everyone in the company is an owner. Invite someone from Team first.`
                : gt`Everyone on the team has this.`;
          return (
            <ListSection
              key={role.role}
              title={role.people.length > 0 ? `${role.name} · ${role.people.length}` : role.name}
              {...(footer === undefined ? {} : { footer })}
            >
              <GovernBullets lines={role.says} />
              {role.people.length === 0 ? (
                <ListRowLayout label={gt`Nobody has this yet.`} disabled />
              ) : (
                role.people.map((one) => {
                  const day = formatKinWhen(one.at, "date", {
                    zone: props.zone ?? undefined,
                    locale: engineLocale(locale),
                  });
                  return (
                    <ListRowLayout
                      key={one.id}
                      leading={<KinAvatar avatar={kinWorkAvatar(principal(one.id))} size="small" />}
                      label={one.name}
                      description={gt`Given by ${{ name: one.by.name }}, ${{ day }}`}
                      accessory={
                        <IconButton
                          icon="xmark"
                          accessibilityLabel={gt`Take ${{ role: role.name }} away from ${{ name: one.name }}`}
                          disabled={blocked}
                          onPress={() => askTake(read, role, one)}
                        />
                      }
                    />
                  );
                })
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
                    setPicking({ read, role });
                  }}
                />
              )}
            </ListSection>
          );
        })
      )}
      {picking === null ? null : (
        <Sheet
          title={gt`Give ${{ role: picking.role.name }}`}
          onClose={() => setPicking(null)}
          dismissDisabled={busy}
        >
          <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
            <View className="gap-5">
              {picking.role.says.length === 0 ? null : (
                <ListSection title={gt`In ${{ space: spaceName }}, this role:`}>
                  <GovernBullets lines={picking.role.says} />
                  <View className="pb-2" />
                </ListSection>
              )}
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
                  if (who !== undefined) askGive(picking.read, picking.role, who);
                }}
              />
            </View>
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}
