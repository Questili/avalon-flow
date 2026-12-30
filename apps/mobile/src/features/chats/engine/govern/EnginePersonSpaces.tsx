import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonNeedChanges,
  avalonRoleChanges,
  avalonRoleNeeds,
  avalonRoleOnlyIn,
  type AvalonNeedPicks,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type {
  AvalonEnginePeople,
  AvalonEngineRole,
  AvalonEngineRoleChange,
} from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { avalonHaptics } from "../../avalonHaptics";
import { useAvalonHostAt } from "../../state/useAvalonHost";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { GovernNotice } from "./EngineGovernParts";
import { EngineRoleNeeds } from "./EngineRoleNeeds";
import { EngineRoleSays } from "./EngineRoleSays";
import { governBlocked } from "./governState";
import { useAvalonEngineOwner, useAvalonEnginePersonSpaces } from "./useAvalonEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;
interface PersonProps {
  readonly target: AvalonWorkTarget;
  readonly person: string;
  readonly name: string;
}

/** On a teammate's own page: the Spaces they can open and as what, for an owner to change. */
export function EnginePersonSpaces(props: PersonProps) {
  return useAvalonEngineOwner(props.target.environmentId) ? <PersonSpaces {...props} /> : null;
}

function PersonSpaces({ target, person, name }: PersonProps) {
  const gt = useGT();
  const m = useMessages();
  const { spaces, may, busy, problem, clear, setRoles } = useAvalonEnginePersonSpaces(
    target,
    person,
  );
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const [open, setOpen] = useState<string | null>(null);
  // A company without Spaces has nothing to say here.
  if (spaces._tag !== "ready" || spaces.value.spaces.length === 0) return null;
  const blocked = governBlocked({ online, may, busy });
  const line = (space: AvalonEnginePeople) => {
    const held = space.roles.filter(
      (role) => role.everyone !== undefined || role.people.length > 0,
    );
    return held.length === 0
      ? m(AVALON_ENGINE_MANAGE_COPY.cantOpenIt)
      : held
          .map((role) =>
            role.everyone === undefined ? role.name : gt`${{ role: role.name }} (everyone)`,
          )
          .join(", ");
  };
  const note = (role: AvalonEngineRole) => {
    const only = role.people[0]?.only ?? role.everyone?.only;
    return [
      ...(role.everyone === undefined ? [] : [m(AVALON_ENGINE_MANAGE_COPY.everyoneHasThis)]),
      ...(only === undefined
        ? []
        : [gt`Only in ${{ spaces: avalonRoleOnlyIn(role, only).join(", ") }}.`]),
    ].join(" ");
  };
  const change = async (
    space: AvalonEnginePeople,
    changes: ReadonlyArray<AvalonEngineRoleChange>,
  ) => {
    if (await setRoles(space, changes)) avalonHaptics.success();
    else avalonHaptics.error();
  };
  const shown = spaces.value.spaces.find((one) => one.space === open);
  return (
    <>
      <ListSection title={gt`Spaces`} footer={m(AVALON_ENGINE_MANAGE_COPY.personSpacesDetail)}>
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
  readonly role: AvalonEngineRole;
  readonly person: string;
  readonly name: string;
  readonly footer: string;
  readonly disabled: boolean;
  readonly onChange: (changes: ReadonlyArray<AvalonEngineRoleChange>) => void;
}) {
  const { role, person, footer } = props;
  const gt = useGT();
  const [picks, setPicks] = useState<AvalonNeedPicks>({});
  /** Switched on, and nothing given until the owner has seen what it wouldn't show. */
  const [asking, setAsking] = useState(false);
  const all = role.everyone !== undefined;
  const named = role.people.length > 0;
  const has = all || named;
  const short = avalonRoleNeeds(role, person);
  const needs = has || asking ? short : [];
  const fixes = avalonNeedChanges(needs, picks, person);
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
            if (!on || short.length === 0) props.onChange(avalonRoleChanges(role, person, on));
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
                props.onChange([...(has ? [] : avalonRoleChanges(role, person, true)), ...fixes]);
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
