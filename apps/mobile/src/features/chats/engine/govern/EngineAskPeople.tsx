import {
  kinPickedNames,
  kinPickNeeds,
  kinPickRole,
  kinRolePickChanges,
  type KinNeedPicks,
  type KinRolePicks,
} from "@t3tools/client-runtime/kin/engine/rolePeople";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinWorkPrincipalKey } from "@t3tools/client-runtime/kin/kinWork";
import { kinPeoplePickerChoices } from "@t3tools/client-runtime/kin/kinWorkList";
import { KinPersonId } from "@t3tools/contracts";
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
import { KinPeoplePicker } from "../../components/KinPeoplePicker";
import { kinHaptics } from "../../kinHaptics";
import { useKinHostAt } from "../../state/useKinHost";
import type { KinWorkTarget } from "../../state/useKinWork";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked, governNames } from "./governState";
import { useKinEnginePeople } from "./useKinEngineGovern";

/** Names a role shows to tap before the rest are found by typing. */
const NAMES = 5;
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;
const principal = (id: string) => ({ _tag: "person" as const, personId: KinPersonId.make(id) });

/** Asked once, where a Space was just published: who should have it. Nothing is given until the tap. */
export function EngineAskPeople(props: {
  readonly target: KinWorkTarget;
  /** What went live with nobody but owners in it. */
  readonly spaces: ReadonlyArray<string>;
  readonly online: boolean;
  /** Over the chat it was published from, not on the Space's own page. */
  readonly over?: boolean;
  readonly onDone: () => void;
}) {
  const { target, spaces, online } = props;
  const gt = useGT();
  const locale = useLocale();
  const resolve = useMessages();
  const [picks, setPicks] = useState<KinRolePicks>({});
  const [needPicks, setNeedPicks] = useState<KinNeedPicks>({});
  const [finding, setFinding] = useState<string | null>(null);
  const { people, refresh, may, busy, problem, clear, setRoles } = useKinEnginePeople(
    target,
    spaces[0]!,
    spaces.slice(1),
  );
  if (props.over === true && people._tag === "loading") return null;
  if (people._tag !== "ready")
    return <GovernGap target={target} state={people} online={online} onRetry={refresh} />;
  const read = people.value;
  // With nobody but owners in the company there is nobody to ask about.
  if (read.team.length === 0) return null;
  const changes = kinRolePickChanges(read, picks, needPicks);
  const blocked = governBlocked({ online, may, busy });
  const names = governNames(read);
  const pickedOf = (role: string) => picks[role] ?? { everyone: false, people: [] };
  const pick = (role: string, person: string | null) =>
    setPicks((was) => kinPickRole(was, role, person));
  const give = async () => {
    if (await setRoles(read, changes)) {
      kinHaptics.success();
      props.onDone();
    } else kinHaptics.error();
  };
  const found = read.roles.find((one) => one.role === finding);
  const title =
    names.length === 1 ? gt`Who should have ${{ name: names[0]! }}?` : gt`Who should have these?`;
  const note = (
    <Text textRole="footnote" className="text-foreground-muted">
      {names.length === 1
        ? gt`Only owners can open it now. Everyone means the whole team, and whoever joins later.`
        : gt`Only owners can open them now. Everyone means the whole team, and whoever joins later.`}
    </Text>
  );
  const roles = (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      {read.roles.map((role) => {
        const picked = pickedOf(role.role);
        // Someone found by typing joins the names, so what was picked is always in sight.
        const shown = read.team.filter((one, at) => at < NAMES || picked.people.includes(one.id));
        const lacks = kinPickNeeds(read, role, picks);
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
              name={kinPickedNames(read, lacks[0]?.who ?? [], locale, resolve)}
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
      label={gt`Only owners for now`}
      disabled={busy}
      onPress={props.onDone}
    />
  );
  const picker =
    found === undefined ? null : (
      <KinPeoplePicker
        several
        choices={kinPeoplePickerChoices(
          read.team.map((one) => ({ who: principal(one.id), name: one.name })),
        )}
        me={null}
        agentLine={null}
        picked={pickedOf(found.role).people.map((id) => kinWorkPrincipalKey(principal(id)))}
        disabled={blocked}
        onPress={(row) => {
          const who = read.team.find((one) => kinWorkPrincipalKey(principal(one.id)) === row.key);
          if (who !== undefined) pick(found.role, who.id);
        }}
      />
    );
  if (props.over === true)
    return (
      <Sheet
        title={found === undefined ? title : gt`Give ${{ role: found.name }}`}
        onClose={props.onDone}
        dismissDisabled={busy}
      >
        <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
          {picker ?? (
            <>
              <View className="px-2">{note}</View>
              {roles}
            </>
          )}
        </SheetScrollView>
        <View className="border-t border-border px-4 pb-safe-offset-3 pt-3">
          {found === undefined ? (
            // One at a time: the sheet opens half high, and closing it leaves only owners too.
            changes.length === 0 ? (
              later
            ) : (
              now
            )
          ) : (
            <Button fullWidth tone="primary" label={gt`Done`} onPress={() => setFinding(null)} />
          )}
        </View>
      </Sheet>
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
      <View className="gap-3">
        {now}
        {later}
      </View>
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

/** Asks whoever just published from a card who should have it, once, over the chat. */
export function EngineAskFromChat(props: {
  readonly target: KinWorkTarget;
  readonly spaces: ReadonlyArray<string>;
}) {
  const [asking, setAsking] = useState(true);
  const online = kinHostLink(useKinHostAt(props.target.environmentId)) === "connected";
  return asking ? (
    <EngineAskPeople {...props} online={online} over onDone={() => setAsking(false)} />
  ) : null;
}
