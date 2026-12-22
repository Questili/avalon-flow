import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_SECTIONS_PAGE } from "@t3tools/client-runtime/avalon/avalonShell";

import { AvalonSectionsSettings } from "./components/AvalonSectionSwitch";
import { AvalonGateView, AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { avalonClient } from "./state/avalonClient";
import { useAvalonGate } from "./state/useAvalonHost";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonSectionsParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

/** Settings › Sections: which parts of Avalon the company uses, and Clients' own name. */
export function AvalonSectionsScreen({ route }: StaticScreenProps<AvalonSectionsParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  return (
    <AvalonWorkFrame title={AVALON_SECTIONS_PAGE.title} onBack={() => navigation.goBack()} form>
      {target === null ? NO_LINK : <AvalonSectionsGate {...target} />}
    </AvalonWorkFrame>
  );
}

/** A teammate who follows the link is told the page is the owner level's, as Avalon's computer is. */
function AvalonSectionsGate(props: AvalonWorkTarget) {
  const gate = useAvalonGate(
    avalonClient.shellSet.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  return gate === null ? (
    <AvalonSectionsSettings {...props} />
  ) : (
    <AvalonGateView
      gate={gate}
      refused={AVALON_SECTIONS_PAGE.onlyOwner}
      label={AVALON_SECTIONS_PAGE.title}
    />
  );
}
