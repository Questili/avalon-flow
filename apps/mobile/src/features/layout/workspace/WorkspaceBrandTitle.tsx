import { useNavigation } from "@react-navigation/native";

import { CompactBrandTitle } from "../../../components/CompactBrandTitle";
import { AvalonListSwitch } from "../../chats/components/AvalonListSwitch";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";

/** The title of a workspace list tab: the brand and the connection status. */
export function WorkspaceBrandTitle(props: {
  readonly accessibilityLabel: string;
  readonly onOpenEnvironments: () => void;
}) {
  const navigation = useNavigation();
  return (
    <WorkspaceConnectionTitle
      grow
      onPress={props.onOpenEnvironments}
      brand={
        <AvalonListSwitch onOpenAvalon={() => navigation.navigate("AvalonChats")}>
          {(trailing) => (
            <CompactBrandTitle
              allowFontScaling={false}
              accessibilityLabel={props.accessibilityLabel}
              fit
              trailing={trailing}
            />
          )}
        </AvalonListSwitch>
      }
    />
  );
}
