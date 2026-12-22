import { makeAvalonModelNameHooks } from "@t3tools/client-runtime/avalon/react/avalonModelNameHooks";

import { serverEnvironment } from "../../../state/server";

export const { useAvalonModelName } = makeAvalonModelNameHooks(serverEnvironment);
