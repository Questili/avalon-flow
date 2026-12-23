import { KIN_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/kin/engine/manageCopy";
import {
  kinNeedChanges,
  kinRoleChanges,
  kinRoleNeeds,
  kinRoleOnlyIn,
  type KinNeedPicks,
} from "@t3tools/client-runtime/kin/engine/rolePeople";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import type { KinEnginePeople, KinEngineRole, KinEngineRoleChange } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { kinHaptics } from "../../kinHaptics";
import { useKinHostAt } from "../../state/useKinHost";
import type { KinWorkTarget } from "../../state/useKinWork";
import { GovernNotice } from "./EngineGovernParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked } from "./governState";
import { useKinEngineOwner, useKinEnginePersonSpaces } from "./useKinEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;
interface PersonProps {
  readonly target: KinWorkTarget;
  readonly person: string;
  readonly name: string;
}

/** On a teammate's own page: the Spaces they can open and as what, for an owner to change. */
export function EnginePersonSpaces(props: PersonProps) {
  return useKinEngineOwner(props.target.environmentId) ? <PersonSpaces {...props} /> : null;
}

function PersonSpaces({ target, person, name }: PersonProps) {
  const gt = useGT();
  const m = useMessages();
  const { spaces, may, busy, problem, clear, setRoles } = useKinEnginePersonSpaces(target, person);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const [open, setOpen] = useState<string | null>(null);
  // A company without Spaces has nothing to say here.
  if (spaces._tag !== "ready" || spaces.value.spaces.length === 0) return null;
  const blocked = governBlocked({ online, may, busy });
  const line = (space: KinEnginePeople) => {
    const held = space.roles.filter(
      (role) => role.everyone !== undefined || role.people.length > 0,
    );
    return held.length === 0
      ? m(KIN_ENGINE_MANAGE_COPY.cantOpenIt)
      : held
          .map((role) =>
            role.everyone === undefined ? role.name : gt`${{ role: role.name }} (everyone)`,
          )
          .join(", ");
  };
  const note = (role: KinEngineRole) => {
    const only = role.people[0]?.only ?? role.everyone?.only;
    return [
      ...(role.everyone === undefined ? [] : [m(KIN_ENGINE_MANAGE_COPY.everyoneHasThis)]),
      ...(only === undefined
        ? []
        : [gt`Only in ${{ spaces: kinRoleOnlyIn(role, only).join(", ") }}.`]),
    ].join(" ");
  };
  const change = async (space: KinEnginePeople, changes: ReadonlyArray<KinEngineRoleChange>) => {
    if (await setRoles(space, changes)) kinHaptics.success();
    else kinHaptics.error();
  };
  const shown = spaces.value.spaces.find((one) => one.space === open);
  return (
    <>
      <ListSection title={gt`Spaces`} footer={m(KIN_ENGINE_MANAGE_COPY.personSpacesDetail)}>
        {spaces.value.spaces.map((space) => (
          <ListRow
            key={space.space}
            label={space.name}
            description={line(space)}
            onPress={() => {
              clear();
              setOpen(space.space);
            }}
          />
        ))}
      </ListSection>
      {shown === undefined ? null : (
        <Sheet
          title={gt`${{ name }} in ${{ space: shown.name }}`}
          open
          onClose={() => setOpen(null)}
        >
          <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
            <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
            {shown.roles.map((role) => (
              <PersonRole
                key={role.role}
                role={role}
                person={person}
                name={name}
                footer={note(role)}
                disabled={blocked}
                onChange={(changes) => void change(shown, changes)}
              />
            ))}
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}

function PersonRole(props: {
  readonly role: KinEngineRole;
  readonly person: string;
  readonly name: string;
  readonly footer: string;
  readonly disabled: boolean;
  readonly onChange: (changes: ReadonlyArray<KinEngineRoleChange>) => void;
}) {
  const { role, person, footer } = props;
  const gt = useGT();
  const [picks, setPicks] = useState<KinNeedPicks>({});
  /** Switched on, and nothing given until the owner has seen what it wouldn't show. */
  const [asking, setAsking] = useState(false);
  const all = role.everyone !== undefined;
  const named = role.people.length > 0;
  const has = all || named;
  const short = kinRoleNeeds(role, person);
  const needs = has || asking ? short : [];
  const fixes = kinNeedChanges(needs, picks, person);
  return (
    <View className="gap-3">
      <ListSection {...(footer === "" ? {} : { footer })}>
        <ListToggleRow
          label={role.name}
          value={has || asking}
          disabled={props.disabled || (all && !named)}
          onValueChange={(on) => {
            setPicks({});
            setAsking(on && short.length > 0);
            if (!on && !has) return;
            if (!on || short.length === 0) props.onChange(kinRoleChanges(role, person, on));
          }}
        />
        {needs.length === 0 ? <EngineRoleSays role={role} /> : null}
      </ListSection>
      <EngineRoleNeeds
        needs={needs}
        name={props.name}
        picks={picks}
        disabled={props.disabled}
        onPick={(space, one) => setPicks((was) => ({ ...was, [space]: one }))}
        action={
          has && fixes.length === 0 ? null : (
            <ListActionRow
              icon="plus"
              tone="accent"
              label={
                has || fixes.length === 0
                  ? gt({ context: "button, gives someone a role" })`Give role`
                  : fixes.length === 1
                    ? gt({ context: "button, gives someone two roles" })`Give both`
                    : gt({ context: "button, gives someone several roles" })`Give all`
              }
              disabled={props.disabled}
              onPress={() => {
                setAsking(false);
                props.onChange([...(has ? [] : kinRoleChanges(role, person, true)), ...fixes]);
              }}
            />
          )
        }
      />
      {needs.length === 0 ? null : (
        <ListSection title={role.name}>
          <EngineRoleSays role={role} />
        </ListSection>
      )}
    </View>
  );
}
