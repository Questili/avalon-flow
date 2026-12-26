import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";

import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { avalonOverlayBottom, useAvalonTab } from "../components/AvalonTab";
import { AvalonUndoToast } from "../components/AvalonUndoToast";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { dismissAvalonEngineDone, avalonEngineDoneAtom, engineDoneHere } from "./engineDone";

/** The last change made here, with its way back, over the page in front and clear of its dock. */
export function EngineDoneToast({
  target,
  space,
}: {
  readonly target: AvalonWorkTarget;
  readonly space?: string | undefined;
}) {
  const focused = useIsFocused();
  const bottom = avalonOverlayBottom(
    useAvalonTab(),
    useAvalonBottomInset() + useContentBottomInset(),
  );
  const done = engineDoneHere(useAtomValue(avalonEngineDoneAtom), target, space);
  return done === null || !focused ? null : (
    <AvalonUndoToast
      key={done.at}
      over
      id={done.at}
      text={done.text}
      brief={done.brief}
      bottom={bottom}
      paused={done.space !== undefined}
      onUndo={done.back}
      onDismiss={() => dismissAvalonEngineDone(done.at)}
    />
  );
}
