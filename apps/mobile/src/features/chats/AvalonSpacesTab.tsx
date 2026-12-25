import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import {
  AvalonSpaceDrafts,
  AvalonSpacesArchived,
  AvalonSpacesStatus,
  useAvalonPlaceDescription,
  useAvalonSpacesPull,
} from "./components/AvalonSpaceSections";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { engineIcon } from "./engine/engineIcon";
import { useEngineMayStart } from "./engine/useEngineBuild";
import { useAvalonPhoneDock } from "./state/useAvalonPhoneDock";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** Every Space this person can open, as a tab of the phone's bar for those who pinned it. */
export function AvalonSpacesTab({ target }: { readonly target: AvalonWorkTarget }) {
  const navigation = useNavigation();
  const gt = useGT();
  const dock = useAvalonPhoneDock(target);
  const { archived, pull } = useAvalonSpacesPull(dock);
  const describe = useAvalonPlaceDescription();
  const mayStart = useEngineMayStart(target);
  const openNew = () => navigation.navigate("AvalonEngineNew", { ...target });
  const open = (space: string) => navigation.navigate("AvalonEngine", { ...target, space });
  return (
    <AvalonWorkFrame
      title={gt`Spaces`}
      pull={pull}
      actions={
        mayStart
          ? [
              {
                icon: "plus",
                accessibilityLabel: gt`New Space`,
                primary: true,
                onPress: openNew,
              },
            ]
          : []
      }
    >
      <AvalonSpacesStatus target={target} dock={dock} onNew={mayStart ? openNew : null} />
      {dock.places.length === 0 ? null : (
        <ListSection>
          {dock.places.map((card) => (
            <ListRow
              key={card.space}
              icon={engineIcon(card.icon)}
              label={card.name}
              {...describe(card)}
              onPress={() => open(card.opens)}
            />
          ))}
        </ListSection>
      )}
      <AvalonSpaceDrafts
        dock={dock}
        onOpen={(draft) => navigation.navigate("AvalonEngineDraft", { ...target, draft })}
      />
      <AvalonSpacesArchived
        ref={archived}
        target={target}
        saysFailed={dock.state._tag === "ready"}
        onOpen={open}
      />
    </AvalonWorkFrame>
  );
}
