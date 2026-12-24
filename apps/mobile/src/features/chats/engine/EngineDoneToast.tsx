import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";

import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { AvalonUndoToast } from "../components/AvalonUndoToast";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { dismissAvalonEngineDone, avalonEngineDoneAtom } from "./useAvalonEngine";

/** The last change here that can be taken back, over the page in front. */
export function EngineDoneToast({ target }: { readonly target: AvalonWorkTarget }) {
  const focused = useIsFocused();
  const bottom = useAvalonBottomInset() + useContentBottomInset() + 12;
  const done = useAtomValue(avalonEngineDoneAtom);
  return done === null ||
    !focused ||
    done.environmentId !== target.environmentId ||
    done.orgId !== target.orgId ? null : (
    <AvalonUndoToast
      over
      key={done.at}
      text={done.text}
      bottom={bottom}
      onUndo={done.back}
      onDismiss={dismissAvalonEngineDone}
    />
  );
}
