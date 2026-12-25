import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";

import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { useAvalonTab } from "../components/AvalonTab";
import { AvalonUndoToast } from "../components/AvalonUndoToast";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { dismissAvalonEngineDone, avalonEngineDoneAtom } from "./useAvalonEngine";

/** The last change made here, with its way back, over the page in front and clear of its dock. */
export function EngineDoneToast({ target }: { readonly target: AvalonWorkTarget }) {
  const focused = useIsFocused();
  const dock = useAvalonTab()?.bottomClearance ?? 0;
  const bottom = useAvalonBottomInset() + useContentBottomInset() + dock + 12;
  const done = useAtomValue(avalonEngineDoneAtom);
  return done === null ||
    !focused ||
    done.environmentId !== target.environmentId ||
    done.orgId !== target.orgId ? null : (
    <AvalonUndoToast
      over
      id={done.at}
      text={done.text}
      brief={done.brief}
      bottom={bottom}
      onUndo={done.back}
      onDismiss={dismissAvalonEngineDone}
    />
  );
}
