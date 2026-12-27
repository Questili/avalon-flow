import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AVALON_MAIL_RULES_IDLE,
  avalonMailRulesRead,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { makeAvalonMailRulesHooks } from "@t3tools/client-runtime/avalon/react/avalonMailRulesHooks";

import { avalonClient } from "../state/avalonClient";
import { avalonHookApp } from "../state/avalonHookApp";
import type { AvalonConnectionsTarget } from "./avalonConnectionTarget";

export const {
  useMailRuleRequest,
  useMailRulePermissions,
  useMailRuleLeads,
  useMailRuleSends,
  useMailRuleSettle,
  useMailRuleForm,
} = makeAvalonMailRulesHooks(avalonHookApp);

/**
 * One company's rules, or one mailbox's, with the block's state. `removed` reads the ones removed
 * in the last 30 days instead, and only while `wanted`.
 */
export function useAvalonMailRules(
  target: AvalonConnectionsTarget,
  connectionId: string | undefined,
  options: { readonly removed?: boolean; readonly wanted?: boolean } = {},
) {
  const { list, can } = useMailRulePermissions(target.environmentId);
  const removed = options.removed === true ? { removed: true as const } : {};
  const listAtom = avalonClient.mailRules({
    environmentId: target.environmentId,
    input:
      connectionId === undefined
        ? { orgId: target.orgId, ...removed }
        : { orgId: target.orgId, connectionId, ...removed },
  });
  const result = useAtomValue(
    can.ready && options.wanted !== false ? listAtom : AVALON_MAIL_RULES_IDLE,
  );
  const reload = useAtomRefresh(listAtom);
  const leads = useMailRuleLeads(target, can.ready);
  return { block: avalonMailRulesRead(list, result), can, reload, leads, waiting: result.waiting };
}
