import type { AvalonRecordSide } from "./avalonWork.ts";

export interface AvalonCommitment {
  readonly side: AvalonRecordSide;
  readonly words: string;
  readonly title: string;
  readonly when: string | null;
}

const tentative =
  /\b(?:if|unless|maybe|either|might|may|could|would|should|possibly|probably|perhaps|hopefully|try|consider|not|never|instead|assuming|pending|depending|example|draft|tentative|cancelled|canceled|but|or)\b/i;
const declaration = /^(.{1,60}?)(?:['’]ll| will| promise to| agree to| agreed to)\s+(.+)$/i;
const action =
  /^(?:send|share|email|deliver|bring|supply|pay|transfer|book|order|complete|finish|review|revise|approve|confirm|prepare|provide|sign|submit|ship|upload|return|call|meet|schedule|make|write|check|follow up|publish|release|update|design|build|arrange|give|get|do|print|collect|issue|post|dispatch|forward|fix|handle)\s+\S/i;
const due =
  /\s+(?:(?:on|by)\s+)?((?:the\s+)?end\s+of\s+)?(?:(?:(this|next)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(today|tomorrow|\d{4}-\d\d-\d\d))$/i;

/** Only positive, direct commitments. Never infer the omitted party in a question or quotation. */
export function avalonAgreementParts(text: string, client?: string): AvalonCommitment[] {
  const result: AvalonCommitment[] = [];
  for (const sentence of text.split(/[.;!\n]+/)) {
    if (/[?"“”`]/.test(sentence) || tentative.test(sentence)) continue;
    for (const clause of sentence.split(/,?\s+and\s+(?=\S+(?:['’]ll| will\b))/i)) {
      const words = clause.trim();
      if (words.length > 280) continue;
      const match = declaration.exec(words);
      if (!match) continue;
      const who = match[1]!;
      const ours = /^(?:I|we)$/i.test(who);
      if (
        !ours &&
        !/^(?:they|the client|the customer)$/i.test(who) &&
        !(
          client &&
          (who.toLowerCase() === client.toLowerCase() ||
            who.toLowerCase() === client.split(/\s+/)[0]?.toLowerCase())
        ) &&
        !(
          client === undefined &&
          /^\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+){0,3}$/u.test(who) &&
          !/^(?:you|it|he|she|who|what|when|how|why|this|that|which|they)$/i.test(who)
        )
      )
        continue;
      const task = match[2]!.trim();
      if (!action.test(task)) continue;
      const date = due.exec(task);
      const [, endOf, qualifier, weekday, day] = date ?? [];
      // "Next Friday" can mean either of two Fridays. Keep it in the task, undated.
      const when =
        qualifier?.toLowerCase() === "next" ? null : ((weekday ?? day)?.toLowerCase() ?? null);
      const withoutDate = date && when ? task.slice(0, date.index) : task;
      // In "do this Friday", "this" may be the object. Keep the whole task rather
      // than dropping an existing chat promise or saving a bare verb.
      const title = (endOf || qualifier) && !action.test(withoutDate) ? task : withoutDate;
      if (!action.test(title)) continue;
      if (!result.some((one) => one.words === words))
        result.push({
          side: ours ? "ours" : "theirs",
          words,
          title: title[0]!.toUpperCase() + title.slice(1),
          when,
        });
    }
  }
  return result;
}
