import {
  avalonPickNeeds,
  avalonPickRole,
  avalonRolePickChanges,
  type AvalonNeedPicks,
  type AvalonRolePicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import { avalonListed } from "@t3tools/client-runtime/avalon/avalonList";
import { avalonWorkPrincipalKey } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import { AvalonPersonId } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { AvalonPeoplePicker } from "../../components/AvalonPeoplePicker";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked, governNames } from "./governState";
import { useAvalonEnginePeople } from "./useAvalonEngineGovern";

/** Names a role shows to tap before the rest are found by typing. */
const NAMES = 5;
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;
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
  const locale = useLocale();
  const m = useMessages();
  const [picks, setPicks] = useState<AvalonRolePicks>({});
  const [needPicks, setNeedPicks] = useState<AvalonNeedPicks>({});
  const [finding, setFinding] = useState<string | null>(null);
  const { people, refresh, may, busy, problem, clear, setRoles } = useAvalonEnginePeople(
    target,
    spaces[0]!,
    spaces.slice(1),
  );
  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;
  const read = people.value;
  // With nobody but owners in the company there is nobody to ask about.
  if (read.team.length === 0) return null;
  const changes = avalonRolePickChanges(read, picks, needPicks);
  const blocked = governBlocked({ online, may, busy });
  const names = governNames(read);
  const pickedOf = (role: string) => picks[role] ?? { everyone: false, people: [] };
  const pick = (role: string, person: string | null) =>
    setPicks((was) => avalonPickRole(was, role, person));
  const nameOf = (who: ReadonlyArray<string | null>) =>
    who.includes(null)
      ? null
      : avalonListed(
          read.team.filter((one) => who.includes(one.id)).map((one) => one.name),
          locale,
          m,
        );
  const give = async () => {
    if (await setRoles(read, changes)) {
      avalonHaptics.success();
      props.onDone();
    } else avalonHaptics.error();
  };
  const found = read.roles.find((one) => one.role === finding);
  return (
    <View className="gap-5">
      <View className="gap-1 px-2">
        <Text textRole="headline" accessibilityRole="header" className="text-foreground">
          {names.length === 1
            ? gt`Who should have ${{ name: names[0]! }}?`
            : gt`Who should have these?`}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {names.length === 1
            ? gt`Only owners can open it now. Everyone means the whole team, and whoever joins later.`
            : gt`Only owners can open them now. Everyone means the whole team, and whoever joins later.`}
        </Text>
      </View>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      {read.roles.map((role) => {
        const picked = pickedOf(role.role);
        // Someone found by typing joins the names, so what was picked is always in sight.
        const shown = read.team.filter((one, at) => at < NAMES || picked.people.includes(one.id));
        const lacks = avalonPickNeeds(read, role, picks);
        return (
          <View key={role.role} className="gap-3">
            <ListSection title={role.name}>
              <EngineRoleSays role={role} />
              <ListToggleRow
                label={gt`Everyone`}
                value={picked.everyone}
                disabled={blocked}
                onValueChange={() => pick(role.role, null)}
              />
              {shown.map((one) => (
                <ListToggleRow
                  key={one.id}
                  label={one.name}
                  value={picked.everyone || picked.people.includes(one.id)}
                  disabled={blocked || picked.everyone}
                  onValueChange={() => pick(role.role, one.id)}
                />
              ))}
              {shown.length === read.team.length ? null : (
                <ListRow
                  label={gt`Someone else`}
                  disabled={blocked || picked.everyone}
                  onPress={() => setFinding(role.role)}
                />
              )}
            </ListSection>
            <EngineRoleNeeds
              needs={lacks.map((one) => one.need)}
              name={nameOf(lacks[0]?.who ?? [])}
              picks={needPicks}
              disabled={blocked}
              onPick={(space, one) => setNeedPicks((was) => ({ ...was, [space]: one }))}
            />
          </View>
        );
      })}
      <View className="gap-3">
        <Button
          fullWidth
          tone="primary"
          label={gt({ context: "button, lets the picked people open a Space" })`Give access`}
          disabled={blocked || changes.length === 0}
          loading={busy}
          onPress={() => void give()}
        />
        <Button
          fullWidth
          tone="secondary"
          label={gt`Only owners for now`}
          disabled={busy}
          onPress={props.onDone}
        />
      </View>
      {found === undefined ? null : (
        <Sheet title={gt`Give ${{ role: found.name }}`} open onClose={() => setFinding(null)}>
          <SheetScrollView
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="on-drag"
            contentContainerStyle={SHEET_CONTENT}
          >
            <AvalonPeoplePicker
              several
              choices={avalonPeoplePickerChoices(
                read.team.map((one) => ({ who: principal(one.id), name: one.name })),
              )}
              me={null}
              agentLine={null}
              picked={pickedOf(found.role).people.map((id) =>
                avalonWorkPrincipalKey(principal(id)),
              )}
              disabled={blocked}
              onPress={(row) => {
                const who = read.team.find(
                  (one) => avalonWorkPrincipalKey(principal(one.id)) === row.key,
                );
                if (who !== undefined) pick(found.role, who.id);
              }}
            />
          </SheetScrollView>
        </Sheet>
      )}
    </View>
  );
}
