import { taskContext } from "./taskContext.ts";
import { makeContextRegistry, type AssembledEntry } from "../../runtime/ContextRegistry.ts";
import { chatAndQuestionsProviders } from "./chatAndQuestions.ts";
import { companyAndWorkProviders } from "./companyAndWork.ts";
import { memoryAndRulesProviders } from "./memoryAndRules.ts";
import { pulseAndMoneyProviders } from "./pulseAndMoney.ts";
import { seatAndHeaderProviders } from "./seatAndHeader.ts";
import {
  LEAD_CONTEXT_SCOPES,
  type LeadContext,
  type LeadContextProvider,
  type LeadContextScope,
  type LeadPartMeta,
  type PromptPart,
} from "./types.ts";
import type { AvalonLeadPromptError } from "./constants.ts";

/** Default character allowances passed to `ContextRegistry.assemble` for LeadPrompt assembly. */
export const LEAD_PROMPT_CHAR_ALLOWANCE = {
  static: 1_000_000,
  dynamic: 1_000_000,
} as const;

// Built-in providers catch expected read errors internally; marking them required ensures defects
// fail the turn loudly instead of silently dropping prompt guards.
export const LEAD_CONTEXT_PROVIDERS: ReadonlyArray<LeadContextProvider> = [
  ...seatAndHeaderProviders,
  ...memoryAndRulesProviders,
  ...chatAndQuestionsProviders,
  taskContext,
  ...companyAndWorkProviders,
  ...pulseAndMoneyProviders,
].map((provider) => ({ ...provider, required: true }));

export const makeLeadContextRegistry = (
  providers: ReadonlyArray<LeadContextProvider> = LEAD_CONTEXT_PROVIDERS,
) => makeContextRegistry<LeadContext, AvalonLeadPromptError, never, LeadPartMeta>(providers);

export const scopesForLeadTurn = (input: {
  readonly confined: boolean;
  readonly ownerOnly: boolean;
  readonly inspectingStanding: boolean;
}): ReadonlyArray<LeadContextScope> => {
  if (input.confined) {
    return [LEAD_CONTEXT_SCOPES.confined];
  }
  return [
    LEAD_CONTEXT_SCOPES.standard,
    input.ownerOnly ? LEAD_CONTEXT_SCOPES.ownerOnly : LEAD_CONTEXT_SCOPES.sharedOnly,
    ...(input.inspectingStanding ? [] : [LEAD_CONTEXT_SCOPES.liveTurn]),
  ];
};

export const entriesToPromptParts = (
  entries: ReadonlyArray<AssembledEntry<LeadPartMeta>>,
): {
  readonly parts: ReadonlyArray<PromptPart>;
  readonly workChanges: ReadonlyMap<string, ReadonlySet<number>> | undefined;
} => {
  const parts: Array<PromptPart> = [];
  let workChanges: ReadonlyMap<string, ReadonlySet<number>> | undefined;
  for (const entry of entries) {
    const meta = entry.meta;
    if (meta === undefined) continue;
    if (meta.kind === "divider") {
      parts.push({ place: "divider", shared: true, text: entry.text });
    } else if (meta.kind === "legacyHeader") {
      parts.push({ place: "legacyHeader", shared: true, lines: meta.lines });
    } else {
      if (meta.workChanges !== undefined) workChanges = meta.workChanges;
      parts.push(
        entry.truncated
          ? {
              ...meta.part,
              text: entry.text,
              ...(typeof meta.part.legacyText === "string" ? { legacyText: entry.text } : {}),
            }
          : meta.part,
      );
    }
  }
  return { parts, workChanges };
};
