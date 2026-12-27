/** Words that match half the tool names and descriptions by accident ("an" is in "Finance"). */
const FILLER = new Set(
  "a an and any at by can do for from how i in is it me my of on or our please that the their them then this to today tomorrow up us we what when with you your".split(
    " ",
  ),
);

/** What people ask for in their own words, and the tool that does it. */
const ASKED_AS: ReadonlyArray<readonly [said: RegExp, tool: string]> = [
  [/^(?:e?mails?|inbox|mailbox)$/u, "avalon_connection_call"],
  [/^(?:remember|memori[sz]e)$/u, "memory_write"],
];

const REMINDER = /^(?:remind(?:ers?|ing|s)?|snooze)$/u;
const ROUTINE = /^(?:recurring|repeat(?:ing|s)?|routines?)$/u;
/** Recurrence only beside a reminder: "every invoice" asks for no schedule. */
const HOW_OFTEN = /^(?:every|each|daily|weekly|monthly|yearly|weekdays?)$/u;
const ENDS = /^(?:cancel|delete|remove|stop)$/u;
const HOLDS = /^(?:pause|resume|hold)$/u;

/** The one tool a reminder or routine is asked of: ending or holding one is not setting one. */
const timedTool = (said: (words: RegExp) => boolean) => {
  if (!said(REMINDER) && !said(ROUTINE)) return [];
  if (said(ENDS)) return ["avalon_cancel"];
  if (said(HOLDS)) return ["avalon_schedule_control"];
  return [said(ROUTINE) || said(HOW_OFTEN) ? "avalon_schedule" : "avalon_defer"];
};

/** A plain-language `tool_search` query as the terms to score: filler out, the tools it means in. */
export const plainSearchTerms = (terms: ReadonlyArray<string>): ReadonlyArray<string> => {
  const kept = terms.filter((term) => !FILLER.has(term));
  const said = (words: RegExp) => terms.some((term) => words.test(term));
  const meant = [
    ...timedTool(said),
    ...ASKED_AS.flatMap(([words, tool]) => (said(words) ? [tool] : [])),
  ];
  return [...new Set([...(kept.length > 0 ? kept : terms), ...meant])];
};
