import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonPickedNames,
  avalonPickNeeds,
  avalonPickRole,
  avalonRolePickChanges,
  type AvalonNeedPicks,
  type AvalonRolePicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import { avalonWorkPrincipalKey } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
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
import { AvalonCardPresses } from "../../widgets/AvalonCardPresses";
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
  const m = useMessages();
  const locale = useLocale();
  const resolve = useMessages();
  const [picks, setPicks] = useState<AvalonRolePicks>({});
  const [needPicks, setNeedPicks] = useState<AvalonNeedPicks>({});
  const [finding, setFinding] = useState<string | null>(null);
  const { people, refresh, may, busy, problem, clear, setRoles } = useAvalonEnginePeople(
    target,
    spaces[0]!,
    spaces.slice(1),
  );
  if (people._tag === "loading") return null;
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
  const give = async () => {
    if (await setRoles(read, changes)) {
      avalonHaptics.success();
      props.onDone();
    } else avalonHaptics.error();
  };
  const found = read.roles.find((one) => one.role === finding);
  const title =
    names.length === 1
      ? m(AVALON_ENGINE_MANAGE_COPY.whoCanOpen)
      : m(AVALON_ENGINE_MANAGE_COPY.whoCanOpenThese);
  const note = (
    <Text textRole="footnote" className="text-foreground-muted">
      {names.length === 1
        ? m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersYet)
        : m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersYetSeveral)}
    </Text>
  );
  const roles = (
    <>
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
              name={avalonPickedNames(read, lacks[0]?.who ?? [], locale, resolve)}
              picks={needPicks}
              disabled={blocked}
              onPick={(space, one) => setNeedPicks((was) => ({ ...was, [space]: one }))}
            />
          </View>
        );
      })}
    </>
  );
  const now = (
    <Button
      fullWidth
      tone="primary"
      label={gt({ context: "button, lets the picked people open a Space" })`Give access`}
      disabled={blocked || changes.length === 0}
      loading={busy}
      onPress={() => void give()}
    />
  );
  const later = (
    <Button
      fullWidth
      tone="secondary"
      label={m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersForNow)}
      disabled={busy}
      onPress={props.onDone}
    />
  );
  const picker =
    found === undefined ? null : (
      <AvalonPeoplePicker
        several
        choices={avalonPeoplePickerChoices(
          read.team.map((one) => ({ who: principal(one.id), name: one.name })),
        )}
        me={null}
        picked={pickedOf(found.role).people.map((id) => avalonWorkPrincipalKey(principal(id)))}
        disabled={blocked}
        onPress={(row) => {
          const who = read.team.find(
            (one) => avalonWorkPrincipalKey(principal(one.id)) === row.key,
          );
          if (who !== undefined) pick(found.role, who.id);
        }}
      />
    );
  return (
    <View className="gap-5">
      <View className="gap-1 px-2">
        <Text textRole="headline" accessibilityRole="header" className="text-foreground">
          {title}
        </Text>
        {note}
      </View>
      {roles}
      <AvalonCardPresses row="access" className="gap-3">
        {now}
        {later}
      </AvalonCardPresses>
      {found === undefined ? null : (
        <Sheet title={gt`Give ${{ role: found.name }}`} open onClose={() => setFinding(null)}>
          <SheetScrollView
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="on-drag"
            contentContainerStyle={SHEET_CONTENT}
          >
            {picker}
          </SheetScrollView>
        </Sheet>
      )}
    </View>
  );
}
