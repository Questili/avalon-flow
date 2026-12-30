import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_DRAFT_OWNER } from "@t3tools/client-runtime/avalon/engine/drafts";
import type { AvalonEngineDraftRole } from "@t3tools/contracts/avalonEngineBuild";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { AvalonTabChips } from "../components/AvalonTabChips";
import { EngineRoleLines } from "./govern/EngineRoleSays";
import { AvalonUnfold } from "../components/avalonRowMotion";

/** Whose eyes a page of made-up records is seen through, and what that role gives. */
export function EngineTryAs(props: {
  readonly roles: ReadonlyArray<AvalonEngineDraftRole>;
  readonly role: string;
  readonly onRole: (role: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const { role, roles } = props;
  if (roles.length < 2) return null;
  const active = roles.find((one) => one.id === role);
  return (
    <View className="gap-3">
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {role === AVALON_DRAFT_OWNER
          ? gt`Look at it as someone else. An owner sees and can do everything.`
          : gt`You see what this person would see.`}
      </Text>
      <AvalonTabChips
        label={gt`Look at it as`}
        tabs={roles.map((one) => ({
          id: one.id,
          label: one.name,
          selected: one.id === role,
          onPress: () => props.onRole(one.id),
        }))}
      />
      {active === undefined || role === AVALON_DRAFT_OWNER ? null : (
        <ListSection>
          <AvalonUnfold open={open}>
            <EngineRoleLines key={role} lines={active.says} />
          </AvalonUnfold>
          <ListActionRow
            tone="accent"
            label={
              open ? gt`Hide what they see and do` : m(AVALON_ENGINE_MANAGE_COPY.whatTheySeeAndDo)
            }
            onPress={() => setOpen(!open)}
          />
        </ListSection>
      )}
    </View>
  );
}
