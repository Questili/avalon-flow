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
import { AvalonAvatar } from "../../components/AvalonAvatar";
import { AvalonPeoplePicker } from "../../components/AvalonPeoplePicker";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineLocale } from "../enginePage";
import { GovernBullets, GovernGap, GovernNotice } from "./EngineGovernParts";
import { governBlocked, governRoleCandidates } from "./governState";
import type { useAvalonEnginePeople } from "./useAvalonEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

type Someone = AvalonEnginePeople["team"][number];
interface Picking {
  /** Snapshot the owner read; the host refuses if the Space's version changed meanwhile. */
  readonly read: AvalonEnginePeople;
  readonly role: AvalonEngineRole;
  /** Chosen person awaiting confirmation inside the sheet (avoids Dialog-over-FormSheet races). */
  readonly chosen: Someone | null;
}

const principal = (id: string) => ({ _tag: "person" as const, personId: AvalonPersonId.make(id) });

/** Who can open a Space, a role at a time: what it lets them do, who has it, give it, take it. */
export function EngineGovernPeople(props: {
  readonly target: AvalonWorkTarget;
  readonly spaceName: string;
  readonly zone: string | null;
  readonly online: boolean;
  readonly state: ReturnType<typeof useAvalonEnginePeople>;
  /** The Spaces inside this one. Each keeps its own people. */
  readonly parts: ReadonlyArray<{ readonly space: string; readonly name: string }>;
  readonly onPart: (part: { readonly space: string; readonly name: string }) => void;
  readonly onProblem: () => void;
}) {
  const { target, spaceName, online, state } = props;
  const { people, refresh, may, busy, problem, clear, setRole } = state;
  const gt = useGT();
  const locale = useLocale();
  const [picking, setPicking] = useState<Picking | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [pendingRole, setPendingRole] = useState<string | null>(null);

  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;

  const read = people.value;
  const blocked = governBlocked({ online, may, busy });
  const runChange = async (
    seen: AvalonEnginePeople,
    change: { readonly role: string; readonly person: string; readonly has: boolean },
  ) => {
    if (busy) return false;
    setPendingRole(change.role);
    const ok = await setRole(seen, change);
    setPendingRole(null);
    if (ok) avalonHaptics.success();
    else {
      avalonHaptics.error();
      props.onProblem();
    }
    return ok;
  };

  const confirmGive = async (seen: AvalonEnginePeople, role: AvalonEngineRole, who: Someone) => {
    await runChange(seen, { role: role.role, person: who.id, has: true });
    setSheetOpen(false);
  };

  const askTake = (seen: AvalonEnginePeople, role: AvalonEngineRole, who: Someone) => {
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
            leading={<AvalonAvatar avatar={avalonWorkAvatar(principal(one.id))} size="small" />}
            label={one.name}
          />
        ))}
      </ListSection>
      {read.roles.length === 0 ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.parts.length === 0
            ? gt`This Space has no roles, so only owners can open it. Ask for one to be added to share it.`
            : gt`Only owners see its first page. The Spaces inside it each have their own people.`}
        </Text>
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
                  const day = formatAvalonWhen(one.at, "date", {
                    zone: props.zone ?? undefined,
                    locale: engineLocale(locale),
                  });
                  return (
                    <ListRowLayout
                      key={one.id}
                      leading={
                        <AvalonAvatar avatar={avalonWorkAvatar(principal(one.id))} size="small" />
                      }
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
        <ListSection title={gt`Inside it`}>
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
                {picking.role.says.length === 0 ? null : (
                  <ListSection title={gt`In ${{ space: spaceName }}, this role:`}>
                    <GovernBullets lines={picking.role.says} />
                  </ListSection>
                )}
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
                    if (who !== undefined) setPicking({ ...picking, chosen: who });
                  }}
                />
              </View>
            ) : (
              <View className="gap-5">
                <ListSection title={gt`In ${{ space: spaceName }}, this role:`}>
                  <ListRowLayout
                    leading={
                      <AvalonAvatar
                        avatar={avalonWorkAvatar(principal(picking.chosen.id))}
                        size="small"
                      />
                    }
                    label={picking.chosen.name}
                    description={picking.role.name}
                  />
                  <GovernBullets lines={picking.role.says} />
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
