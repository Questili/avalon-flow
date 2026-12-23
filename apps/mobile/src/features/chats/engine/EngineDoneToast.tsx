import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";

import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useKinBottomInset } from "../components/KinScrollView";
import { KinTasksUndoToast } from "../components/KinTasksUndoToast";
import type { KinWorkTarget } from "../state/useKinWork";
import { dismissKinEngineDone, kinEngineDoneAtom } from "./useKinEngine";

/** The last change here that can be taken back, over the page in front. */
export function EngineDoneToast({ target }: { readonly target: KinWorkTarget }) {
  const focused = useIsFocused();
  const bottom = useKinBottomInset() + useContentBottomInset() + 12;
  const done = useAtomValue(kinEngineDoneAtom);
  return done === null ||
    !focused ||
    done.environmentId !== target.environmentId ||
    done.orgId !== target.orgId ? null : (
    <KinTasksUndoToast
      key={done.at}
      text={done.text}
      bottom={bottom}
      onUndo={done.back}
      onDismiss={dismissKinEngineDone}
    />
  );
}
