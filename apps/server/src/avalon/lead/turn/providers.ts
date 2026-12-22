import { acp, antigravity } from "./providers/acp.ts";
import { claude } from "./providers/claude.ts";
import { codex } from "./providers/codex.ts";
import { opencode } from "./providers/opencode.ts";
import type { AvalonProvider } from "./providers/provider.ts";

// Resolve the adapters after initialization. They import the session planner, which uses this list.
export const avalonProviders = () => [claude, codex, acp, antigravity, opencode] as const;

export const avalonProviderOf = (
  driver: string | undefined,
):
  | (Pick<
      AvalonProvider<never>,
      "instructionPlacement" | "promptCache" | "sessionCarry" | "turnContextBeside"
    > & {
      readonly backgroundRun?: object;
    })
  | undefined => avalonProviders().find((provider) => provider.driver === driver);
