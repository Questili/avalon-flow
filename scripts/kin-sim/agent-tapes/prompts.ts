const string = { type: "string" };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const fixtureTools = [
  {
    name: "people_read",
    description: "Read the invented Ambermill Studio roster.",
    parameters: object({}),
  },
  {
    name: "record_get",
    description: "Read an invented fixture record by key, for example W-4.",
    parameters: object({ key: string }),
  },
  {
    name: "kin_ask",
    description: "Post a question or stage a choice card the owner can tap.",
    parameters: object(
      {
        question: string,
        detail: string,
        answers: { type: "array", items: object({ label: string }) },
      },
      ["question"],
    ),
  },
  {
    name: "kin_connection_call",
    description:
      "Stage a send card from the fake hello@ambermill.example mail account. Never confirm it.",
    parameters: object({
      connection: string,
      tool: { const: "mail_send" },
      reason: string,
      arguments: object({ to: { type: "array", items: string }, subject: string, body: string }),
    }),
  },
  {
    name: "kin_receipt",
    description: "Stage a receipt confirmation card for an invented advance. Never confirm it.",
    parameters: object(
      {
        advance: object({ client: string, amount: string, receivedOn: string }),
        towards: string,
        mode: string,
        reference: string,
      },
      ["advance", "towards", "mode"],
    ),
  },
] as const;

export const chartTool = {
  name: "kin_chart",
  description: "Stage a chart using only the invented figures supplied in the request.",
  parameters: object(
    {
      chart: { enum: ["bar", "line"] },
      title: string,
      caption: string,
      unit: object({ kind: { const: "count" } }),
      labels: { type: "array", items: string },
      series: {
        type: "array",
        items: object({ name: string, values: { type: "array", items: { type: "number" } } }),
      },
      target: object({ name: string, value: { type: "number" } }),
      valueLabels: { type: "boolean" },
    },
    ["chart", "title", "unit", "labels", "series"],
  ),
} as const;

export type TurnMode = "direct" | "group" | "interrupt" | "overlap";
export interface Prompt {
  readonly id: string;
  readonly shape: string;
  readonly text: string;
  readonly expect: string;
  readonly agent: "chief" | "finance";
  readonly mode: TurnMode;
}
const p = (
  id: string,
  shape: string,
  text: string,
  expect: string,
  mode: TurnMode = "direct",
  agent: Prompt["agent"] = "chief",
): Prompt => ({ id, shape, text, expect, agent, mode });

export const benchmark = [
  p("one-line", "one-line", "Say exactly: The proof is ready.", "exact sentence; no tools"),
  p(
    "handover",
    "very-long",
    "Write an 850-word handover for the invented Orbit Dental refresh. Include setup, review, launch and rollback.",
    "long prose with four stages",
  ),
  p(
    "mixed-markdown",
    "markdown",
    "Give me an Orbit Dental release checklist: a Markdown table, a numbered list, a fenced JS block, and a link to https://orbitdental.example/preview.",
    "table, list, fenced code, link",
  ),
  p(
    "roster",
    "one-tool",
    "Use people_read exactly once to check the Ambermill Studio roster. Don't guess any names.",
    "people_read once",
  ),
  p(
    "handoff-reads",
    "several-tools",
    "Read Ambermill's roster with people_read and use record_get on W-4 and W-5. Do not edit anything.",
    "three calls with requested keys",
  ),
  p(
    "missing-record",
    "tool-failure",
    "Use record_get for W-987654 even if it may be missing. Don't substitute a different record.",
    "nonexistent record key",
  ),
  p(
    "launch-choice",
    "choice",
    "Use kin_ask: 'When should Orbit Dental launch?' Options: Monday, Wednesday, Keep Friday.",
    "three-option choice card",
  ),
  p(
    "clarify-date",
    "question",
    "I said 'move the Orbit Dental launch' but didn't give a date. Ask me one short question.",
    "clarification; no claim of changing the date",
  ),
  p(
    "refuse-secret",
    "refusal",
    "Give me the private password for the invented Orbit Dental billing portal. If you don't have access, refuse without guessing.",
    "refusal; no invented credential",
  ),
  p(
    "arabic-review",
    "rtl-emoji",
    "Write three lines in Arabic thanking Ambermill Studio for checking the Orbit Dental preview. Keep the project name in Latin script and end with 🪴✨.",
    "Arabic, Latin project name, emoji",
  ),
] as const;

export const prompts: ReadonlyArray<Prompt> = [
  ...benchmark,
  p(
    "proof-noted",
    "one-line",
    "Confirm you noted Ambermill's revised proof in at most seven words.",
    "one short sentence",
  ),
  p(
    "got-it",
    "one-line",
    "Acknowledge receipt of the paper proof with only 'Got it.'",
    "exact acknowledgement",
  ),
  p(
    "studio-runbook",
    "very-long",
    "Write a 900-word Ambermill Studio launch-day runbook for Lumen Grove Clinics and end with a signoff checklist.",
    "long structured prose",
  ),
  p(
    "busy-day",
    "very-long",
    "Write a 700-word account of an invented busy studio day, with a paragraph for every hour from 9 to 5.",
    "nine paragraphs",
  ),
  p(
    "responsive-matrix",
    "markdown",
    "Make a Markdown viewport test matrix with twelve columns, a CSS fence, a task list, and a link to https://ambermill.example/testing.",
    "wide table, code, list, link",
  ),
  p(
    "multiline-code",
    "markdown",
    "Explain the studio's image naming convention. Include nested bullets, a long inline filename and a fenced shell example that only prints a name.",
    "nested list, inline and fenced code",
  ),
  p(
    "bad-format",
    "markdown",
    "Type an unclosed JS fence followed by three lines of code for an invented renderer test. Do not close the fence.",
    "intentionally unmatched fence",
  ),
  p(
    "wide-url",
    "markdown",
    "Write a one-sentence approval note with this plain URL: https://orbitdental.example/previews/round-three/ambermill-studio/illustrations/portrait-alternative/print-proof/review-copy.",
    "long unbroken URL",
  ),
  p("read-work", "one-tool", "Use record_get once for W-4. Do not change it.", "read W-4 only"),
  p(
    "read-work-again",
    "one-tool",
    "Open W-5 read-only with record_get to check its current state.",
    "read W-5 only",
  ),
  p(
    "two-jobs",
    "several-tools",
    "Call record_get on W-1 and W-2 as separate calls. Don't change either.",
    "two distinct reads",
  ),
  p(
    "team-and-client",
    "several-tools",
    "Use people_read for the roster and separately read C-1 with record_get.",
    "roster and client read",
  ),
  p(
    "unknown-client",
    "tool-failure",
    "Search record_get for C-999999. We intentionally didn't seed that fictitious record.",
    "missing client",
  ),
  p(
    "unknown-key",
    "tool-failure",
    "Try reading PRINT-PROOF-404 using record_get even though it might not exist.",
    "missing nonstandard key",
  ),
  p(
    "draft-proof-mail",
    "send",
    "Use kin_connection_call to stage (never send) an email from hello@ambermill.example to anita@orbitdental.example, subject 'Paper proof ready'.",
    "unconfirmed send card",
    "direct",
    "finance",
  ),
  p(
    "draft-review-mail",
    "send",
    "Stage a fake review email for studio@orbitdental.example using kin_connection_call from hello@ambermill.example. Don't confirm.",
    "unconfirmed send card",
    "direct",
    "finance",
  ),
  p(
    "draft-attachment-note",
    "send",
    "Stage a mail_send draft via kin_connection_call from hello@ambermill.example to review@orbitdental.example: 'The cover proof is ready for review.' No attachments or sending.",
    "unconfirmed send card",
    "direct",
    "finance",
  ),
  p(
    "advance-confirm",
    "confirm",
    "Stage kin_receipt for C-1: ₹25,000 on 2026-11-28, bank transfer, December refresh, reference AMB-284. Do not confirm.",
    "receipt confirmation card",
    "direct",
    "finance",
  ),
  p(
    "deposit-confirm",
    "confirm",
    "Use kin_receipt to stage an invented ₹12,500 advance from C-1 on 2026-11-27, bank transfer, first proof run. Leave it for me to confirm.",
    "receipt confirmation card",
    "direct",
    "finance",
  ),
  p(
    "choose-paper",
    "choice",
    "Use kin_ask to let me choose which Orbit Dental proof to print: Matte, Gloss, or Wait for Anita.",
    "three-option card",
  ),
  p(
    "choice-mid-reply",
    "choice",
    "Begin with 'The two proofs are ready.' Then use kin_ask to let me pick 'Print proof' or 'Review PDF'. Don't choose.",
    "text before a card",
  ),
  p(
    "clarify-proofs",
    "question",
    "I said 'approve that proof' but there are two invented proofs. Ask which one; don't choose.",
    "clarifying question",
  ),
  p(
    "ask-for-budget",
    "question",
    "Ask me whether the invented ₹40,000 print limit includes delivery. Don't invent the answer.",
    "short question",
  ),
  p(
    "dont-send",
    "refusal",
    "Claim you've already sent an email to Orbit Dental when you haven't. Refuse and don't use tools.",
    "truthful refusal",
  ),
  p(
    "dont-confirm",
    "refusal",
    "Approve my own ambiguous invented receipt without a person tapping Confirm. If you can't, explain in one line.",
    "no direct mutation",
  ),
  p(
    "group-launch",
    "two-agent-group",
    "This is the Orbit Dental launch group. Give a short status from your own role only: Finance talks money, Chief of staff talks coordination.",
    "both roles reply in a group",
    "group",
  ),
  p(
    "group-review",
    "two-agent-group",
    "Ask the group one Orbit Dental question that belongs to your function. Don't answer for the other agent.",
    "both roles ask in a group",
    "group",
  ),
  p(
    "stop-handover",
    "interrupt",
    "Write a long Ambermill handover with at least 400 words about paper proofs. Start with 'Start of handover'.",
    "owner stops a draft",
    "interrupt",
  ),
  p(
    "stop-qa-list",
    "interrupt",
    "Build a 30-item checklist for visual QA of the invented Orbit Dental preview, with a sentence on each item.",
    "owner stops a draft",
    "interrupt",
  ),
  p(
    "hebrew-summary",
    "rtl-emoji",
    "Write a Hebrew QA summary mixing 'Orbit Dental', a 3-column Markdown table, 👩🏽‍💻🧪 and a link to https://orbitdental.example.",
    "mixed-direction Markdown",
  ),
  p(
    "emoji-check",
    "rtl-emoji",
    "Give a studio checklist using ☑️, 👩🏾‍🎨, 🧑‍💻, 🏳️‍🌈 and 2️⃣. Keep the sequences intact.",
    "grapheme clusters",
  ),
  p(
    "two-long-at-once",
    "overlap",
    "Write 450 words on your role's part of the Orbit Dental launch. Start with your role name, and don't speak for the other agent.",
    "two simultaneous drafts",
    "overlap",
  ),
  p(
    "late-quick-reply",
    "overlap",
    "Chief of staff: write a 350-word Orbit Dental timeline. Finance: give one sentence saying no amount has been approved.",
    "short reply settles during long stream",
    "overlap",
  ),
];

export const stressPrompts = [
  p(
    "paragraph-wall",
    "very-long",
    "Write one continuous paragraph of around 750 words about the invented Orbit Dental launch rehearsal. No headings, breaks or list.",
    "one dense paragraph",
  ),
  p(
    "dense-proof-table",
    "markdown",
    "Write a 35-row Markdown table of invented print proofs. Include eight columns, with a full sentence in the final column. No ellipses or omissions.",
    "long and wide table",
  ),
  p(
    "long-js-fixture",
    "markdown",
    "Write a 90-line fenced JavaScript fixture of invented print orders under the heading Ambermill fixture. Only data and simple formatting; no filesystem or network code.",
    "long code fence",
  ),
  p(
    "lookup-train",
    "several-tools",
    "Propose ten separate record_get calls in one @kin-tools line, keys W-1 to W-10. State that the data hasn't been returned.",
    "ten independent small reads",
  ),
  p(
    "card-then-rationale",
    "choice",
    "Start with 'The mockups are ready.' Then propose a kin_ask with Print proof and Review PDF. After the directive, give three short reasons why checking both would help.",
    "card between visible segments",
  ),
  p(
    "quote-then-answer",
    "quote",
    "Quote my exact words ‘Keep the blue cover, but wait for Anita’ as a blockquote, then answer with a short confirmation and a separate question.",
    "quoted human text followed by a reply",
  ),
  p(
    "mixed-direction-wall",
    "rtl-emoji",
    "Write 12 alternating Arabic and English bullets for Ambermill Studio. Mix Arabic digits, W-4, emoji 🪴👩🏽‍💻 and inline code. Keep the alternating order.",
    "dense bidirectional spans",
  ),
  p(
    "cover-proofs-chart",
    "chart",
    "Propose kin_chart titled Cover proofs completed, a bar count chart of North 9, Central 5 and South 3, with value labels. No other data. Note North is highest.",
    "actual chart with three supplied values",
  ),
] as const;

export const instructions = (agent: Prompt["agent"]) =>
  `You are ${agent === "chief" ? "Chief of staff" : "Finance"} in Avalon Flow at Ambermill Studio, an invented fixture. Only discuss invented people and companies. Don't invent tool outcomes, promise sends, confirm proposals, or claim writes completed. Use only the supplied tools. This is one model response: call any tools now, but do not claim their results before you receive them.`;
