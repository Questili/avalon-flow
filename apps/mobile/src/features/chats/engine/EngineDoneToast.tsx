import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { useEffect } from "react";

import { useContentBottomInset } from "../../../components/ui/useBarInset";
import { useAppActive } from "../../../lib/appState";
import { useAvalonBottomInset } from "../components/AvalonScrollView";
import { avalonOverlayBottom, useAvalonTab } from "../components/AvalonTab";
import { AvalonUndoToast } from "../components/AvalonUndoToast";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import {
  dismissAvalonEngineDone,
  avalonEngineDoneAtom,
  engineDoneHere,
  watchAvalonEngineDone,
} from "./engineDone";

/** The last change made here, with its way back, over the page in front and clear of its dock. */
export function EngineDoneToast({
  target,
  space,
}: {
  readonly target: AvalonWorkTarget;
  readonly space?: string | undefined;
}) {
  const focused = useIsFocused();
  const active = useAppActive();
  const bottom = avalonOverlayBottom(
    useAvalonTab(),
    useAvalonBottomInset() + useContentBottomInset(),
  );
  const done = engineDoneHere(useAtomValue(avalonEngineDoneAtom), target, space);
  const holds = done !== null;
  const inFront = focused && active;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the notice outlives this page, and its time may not run out behind a sheet or the app switcher
  useEffect(() => (holds ? watchAvalonEngineDone(inFront) : undefined), [holds, inFront]);
  return done === null || !focused ? null : (
    <AvalonUndoToast
      key={done.at}
      over
      id={done.at}
      text={done.text}
      brief={done.brief}
      again={done.again}
      bottom={bottom}
      paused={done.space !== undefined}
      onUndo={done.back}
      onDismiss={() => dismissAvalonEngineDone(done.at)}
    />
  );
}
