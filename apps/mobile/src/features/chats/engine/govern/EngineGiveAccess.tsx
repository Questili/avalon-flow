import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonNeedSays,
  type AvalonAccessOffer,
} from "@t3tools/client-runtime/avalon/engine/rolePeople";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { avalonHaptics } from "../../avalonHaptics";
import { EngineRoleSays } from "./EngineRoleSays";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** Asks an owner to let in whoever they just gave a task to. Nothing is given until the tap. */
export function EngineGiveAccess(props: {
  readonly offer: AvalonAccessOffer;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly give: () => Promise<boolean>;
  /** The sheet has gone, whichever way it was answered. */
  readonly onClosed: () => void;
}) {
  const { busy, problem } = props;
  const { person, space, role, needs } = props.offer;
  const m = useMessages();
  const [open, setOpen] = useState(true);
  const give = async () => {
    if (await props.give()) {
      avalonHaptics.success();
      setOpen(false);
    } else avalonHaptics.error();
  };
  return (
    <Sheet
      title={m(AVALON_ENGINE_MANAGE_COPY.letThemOpen(person.name, space))}
      open={open}
      onClose={props.onClosed}
      dismissDisabled={busy}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        {problem === null ? null : <Notice tone="danger" message={problem} />}
        <Text className="px-2 text-foreground">
          {m(AVALON_ENGINE_MANAGE_COPY.cantOpenTheirTask(person.name, space, role.name))}
        </Text>
        <ListSection title={role.name}>
          <EngineRoleSays role={role} />
          {needs.map((need) => (
            <ListRowLayout
              key={`${need.space}:${need.follow}`}
              icon="exclamationmark.triangle"
              label={avalonNeedSays(need, person.name, m)}
            />
          ))}
        </ListSection>
        <View className="gap-3">
          <Button
            fullWidth
            tone="primary"
            label={m(AVALON_ENGINE_MANAGE_COPY.giveAccess)}
            loading={busy}
            onPress={() => void give()}
          />
          <Button
            fullWidth
            tone="secondary"
            label={m(AVALON_ENGINE_MANAGE_COPY.notNow)}
            disabled={busy}
            onPress={() => setOpen(false)}
          />
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
