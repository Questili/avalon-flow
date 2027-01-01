import { makeAvalonTapHooks } from "@t3tools/client-runtime/avalon/react/avalonTap";

import { useAtomCommand } from "../../../state/use-atom-command";
import { sayAvalonProblem } from "../avalonTaps";

export const { useAvalonTap } = makeAvalonTapHooks({
  useAtomCommand,
  sayProblem: sayAvalonProblem,
});
