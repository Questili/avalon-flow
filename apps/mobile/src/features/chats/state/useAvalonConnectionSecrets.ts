import { makeAvalonConnectionSecretsHooks } from "@t3tools/client-runtime/avalon/react/avalonConnectionSecretsHooks";

import { avalonClient } from "./avalonClient";

export const { useAvalonConnectionSecrets } = makeAvalonConnectionSecretsHooks(avalonClient);
