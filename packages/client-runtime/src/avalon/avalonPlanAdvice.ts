import type { AvalonAgentDefaults } from "@t3tools/contracts/avalonLead";
import { avalonAccountKind } from "@t3tools/contracts/avalonProviders";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";

/** Said where a teammate is added. The server holds the rule (`people/companyKey.ts`). */
export const AVALON_PERSONAL_PLAN_ADVICE = msg(
  "Your agents run on an AI plan, which is for one person. A team needs your company's own API key.",
);

/** Whether the account the company's agents run on is known to be a plan, sold to one person. */
export function avalonOnPersonalPlan(
  defaults: AsyncResult.AsyncResult<AvalonAgentDefaults, unknown>,
  providers: ReadonlyArray<ServerProvider> | null | undefined,
): boolean {
  const instanceId = Option.getOrNull(AsyncResult.value(defaults))?.model?.instanceId;
  const inUse = providers?.find((provider) => provider.instanceId === instanceId);
  return inUse !== undefined && avalonAccountKind(inUse) === "plan";
}
