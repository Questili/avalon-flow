import { makeAvalonTapHooks } from "@t3tools/client-runtime/avalon/react/avalonTap";

import { useAtomCommand } from "../state/use-atom-command";
import { toastAvalonProblem } from "./avalonUndoToast";

export const { useAvalonTap } = makeAvalonTapHooks({
  useAtomCommand,
  sayProblem: toastAvalonProblem,
});
