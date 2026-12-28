/** Which agent to ask about money: one whose name or domain says so, else the front door. */
export function avalonMoneyAgent<
  Lead extends { readonly name: string; readonly domain: string; readonly retired?: unknown },
>(leads: ReadonlyArray<Lead>): Lead | null {
  const live = leads.filter((lead) => lead.retired === undefined);
  const named = (pattern: RegExp) =>
    live.find((lead) => pattern.test(`${lead.name} ${lead.domain}`));
  return named(/financ|account|money|books/i) ?? named(/chief/i) ?? live[0] ?? null;
}
