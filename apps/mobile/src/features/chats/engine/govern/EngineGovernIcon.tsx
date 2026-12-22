import type { KinEngineIcon } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { KinSpaceIconSheet } from "../../components/KinSpaceIconSheet";
import { kinHaptics } from "../../kinHaptics";
import type { KinWorkTarget } from "../../state/useKinWork";
import { engineIcon } from "../engineIcon";
import { GovernNotice } from "./EngineGovernParts";
import { useKinEngineAdjust } from "./useKinEngineGovern";

/** The icon a Space is found by, and every other it could have. A tap changes it for everyone. */
export function EngineGovernIcon(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly online: boolean;
}) {
  const gt = useGT();
  const { view, may, busy, problem, clear, apply } = useKinEngineAdjust(props.target, props.space);
  const [open, setOpen] = useState(false);
  if (view._tag !== "ready") return null;
  const now = view.value.icon ?? "squares";
  const blocked = !props.online || !may || busy;

  const pick = async (icon: KinEngineIcon) => {
    setOpen(false);
    if (icon === now) return;
    const done = await apply(view.value.version, { icon });
    if (done === null) kinHaptics.error();
    else kinHaptics.success();
  };

  return (
    <>
      {problem === null ? null : <GovernNotice online may problem={problem} onDismiss={clear} />}
      <ListSection title={gt`Icon`}>
        <ListRow
          icon={engineIcon(now)}
          label={gt`Change the icon`}
          description={gt`Shown wherever people find this Space.`}
          disabled={blocked}
          onPress={() => setOpen(true)}
        />
      </ListSection>
      {!open ? null : (
        <KinSpaceIconSheet
          title={gt`Icon for ${{ name: props.spaceName }}`}
          icon={now}
          onPick={(icon) => void pick(icon)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
