import type { PhoneStep } from "../chat-shell.ts";
import type { PhoneWitness } from "../../witness.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import {
  button as option,
  chief,
  contains,
  finance,
  root,
  held,
  hold,
  recipe,
  reveal,
  tap,
  textWait,
  type,
} from "./steps.ts";

const scene = (witness: string | PhoneWitness, steps: readonly PhoneStep[] = [], route = chief) =>
  recipe(route, witness, steps);

const pending = (button: string, steps: readonly PhoneStep[] = [tap(button)], route = chief) =>
  scene(held(button), steps, route);

const withRuleHit = (recipe: ReturnType<typeof scene>, id: string) => ({
  ...recipe,
  ruleHits: [id],
});

const fixtureChat = `${root}/chats/{fixtureChat}`;
const composer = "Message Chief of staff";
const prepareComposer: readonly PhoneStep[] = [textWait(composer), { do: "wait" }];
const send = (value: string) => [...prepareComposer, type(composer, value), tap("Send")];

const printerChange = "What should the printer change?";
const mailEdit = (value: string) => [tap("Edit"), ...revealField("Mail message", value)];
const revealField = (label: string, value: string): readonly PhoneStep[] => [
  { do: "scroll", target: contains(label) },
  type(label, value),
];
const renderedTap = (label: string): PhoneStep => ({
  do: "tap",
  target: `rendered-action:${label}`,
});
const copied = (title: string, ruleHits?: readonly string[]) => ({
  ...scene({ text: title, rendered: { text: "Text copied", minimumHeight: 14 } }, [
    textWait(title),
    renderedTap("Copy text"),
  ]),
  ...(ruleHits ? { ruleHits } : {}),
});
export const swatchName = "Ambermill-cover-swatch.png";
const swatchOpen = `Open ${swatchName}`;
const swatchUploading = `Uploading ${swatchName}`;
const swatchRetry = `Retry uploading ${swatchName}`;
const pickSwatch = (anchor?: string): readonly PhoneStep[] => [
  { do: "tap", target: `ax-optional-button:Remove ${swatchName}` },
  anchor === undefined
    ? { do: "tap", target: 'label="Add attachment" role="button"' }
    : renderedTap(`Add attachment|${anchor}`),
  textWait("Photo Library"),
  tap("Photo Library"),
  { do: "tap", target: "picker-swatch:bd784c,87a48d,354963@364,134" },
];
const allowVisual = [
  textWait("This visual asks to load from print-previews.example."),
  { do: "tap", target: 'label="Allow" role="button"' } as const,
];
const allowVisualForAll: PhoneStep = {
  do: "tap",
  target: 'label="Allow for every visual" role="button"',
};
const legacyApproval = {
  unavailable:
    "The native card renderer always shows the retired-approval notice; it has no closed or failed legacy approval state.",
};
const noSimulatorDictation = {
  unavailable:
    "On Kin walk 4 the native Apple Speech module is installed but reports isAppleSpeechAvailable=false. Kin hides Start dictation before either recording or requesting microphone access.",
};
const unknownThread = {
  unavailable:
    "The Kin-only development app removes the coding-thread target and unknown-environment notice from task cards.",
};

const outbox = (message: string, status: string) =>
  scene(`You: ${message} ${status}`, send(message));

export const chat: Readonly<Record<string, PhoneOverride>> = {
  "phone-dictation": noSimulatorDictation,
  "phone-dictation-denied": noSimulatorDictation,
  "phone-empty-composer": pending("Send", []),
  "phone-long-composer": scene({ text: composer, type: "TextView", valueIncludes: "Proof 12:" }, [
    type(
      composer,
      Array.from({ length: 12 }, (_, i) => `Proof ${i + 1}: Check the border before pickup.`).join(
        "\n",
      ),
    ),
  ]),
  "phone-message-actions": scene(option("More reactions"), [hold("The pickup plan is in W-2.")]),
  "phone-message-developer": scene(option("What happened in this reply"), [
    hold("The studio’s signed proofs are in the reception drawer."),
  ]),
  "phone-message-selecting": scene("Message text", [
    hold("Pick up the press proof at four"),
    tap("Select text"),
  ]),
  "phone-country-picker": scene("Find a country", [tap("Choose a country")]),
  "phone-delete-outbox": scene(
    {
      text: "Delete this message?",
      alongside: [{ text: "It was never sent.", inViewport: true }, option("Delete")],
    },
    [
      ...send("Please move the catalogue proofs to the north desk."),
      textWait(
        "You: Please move the catalogue proofs to the north desk. Not sent: you can't post here.",
      ),
      hold(
        "You: Please move the catalogue proofs to the north desk. Not sent: you can't post here.",
      ),
    ],
  ),
  "phone-file-actions": {
    unavailable:
      "KinMessageBubble has no long-press text bubble for an attachment-only row. The file itself opens its preview instead.",
  },
  "phone-attachments-offline": scene(
    {
      ...held("Attachments send once the server is connected."),
      alongside: [{ text: `Remove ${swatchName}`, type: "Button", inViewport: true }],
      rendered: { text: "Attachments send once the server is connected.", minimumHeight: 14 },
      withoutText: [swatchUploading, swatchRetry],
    },
    [...pickSwatch(), textWait(swatchOpen), { do: "wait" }, { do: "offline", ms: 60_000 }],
  ),
  "upload-pending": {
    ...scene(swatchUploading, pickSwatch()),
    ruleHits: ["mint-attachment-pending"],
  },
  "upload-refused": {
    ...scene(
      {
        ...option(swatchRetry),
        rendered: { text: "Retry or remove the failed attachment.", minimumHeight: 14 },
      },
      pickSwatch(),
    ),
    ruleHits: ["refuse-attachment-upload"],
  },
  "send-pending-file": {
    ...scene(
      {
        text: "You: Here are the print collection notes. Sending…",
        rendered: { host: "ActivityIndicatorView" },
      },
      [...pickSwatch(), textWait(swatchOpen), ...send("Here are the print collection notes.")],
    ),
    ruleHits: ["send-file-pending"],
  },
  "send-pending": outbox("The signed cover proof is on the table.", "Sending…"),
  "send-offline": scene("Waiting for connection", [
    textWait(composer),
    { do: "offline", ms: 60_000 },
    ...send("The printer has moved the pickup window."),
  ]),
  "send-stuck": scene("Not sent yet", [
    textWait(composer),
    { do: "offline", ms: 240_000 },
    ...send("Leave the sample book at the front desk."),
    textWait("Waiting for connection"),
    { do: "wait", ms: 181_000 },
  ]),
  "send-refused": outbox(
    "Can we move the print pickup to Thursday?",
    "Not sent: you can't post here.",
  ),
  "approval-closed": legacyApproval,
  "approval-failed": legacyApproval,
  "approval-retired": scene("Approvals were removed from Avalon Flow."),
  "ask-dismiss-pending": pending("Dismiss this question without choosing"),
  "ask-attachment-pending": {
    ...scene(
      { text: swatchUploading, rendered: { text: "Approved cover proof", minimumHeight: 14 } },
      [textWait("Can you attach the approved cover?"), ...pickSwatch("Approved cover proof")],
    ),
    ruleHits: ["proof-upload-hung"],
  },
  "ask-ended": scene("Nothing was done"),
  "ask-facts": scene("Confirm copies", [], fixtureChat),
  "ask-for-person": scene(
    {
      text: "Can you approve the catalogue cover, Meera?",
      rendered: { text: "For Meera Iyer", minimumHeight: 14 },
    },
    [],
    fixtureChat,
  ),
  "ask-in-place": scene("Which paper should I set aside for the final proofs?", [
    { do: "tap", target: contains("I asked you a question about the proofs.") },
  ]),
  "ask-in-place-loading": scene(
    { text: "Asked of you", rendered: { host: "ActivityIndicatorView" } },
    [{ do: "tap", target: contains("I left you a private question about the cover proofs.") }],
  ),
  "ask-words": {
    ...scene(
      {
        ...held("Send"),
        alongside: [{ text: printerChange, valueIncludes: "Keep the running title clear" }],
        rendered: { host: "ActivityIndicatorView" },
      },
      [
        tap("Reply in words"),
        textWait(printerChange),
        { do: "type", value: "Keep the running title clear of the binding." },
        renderedTap(`Send|label:${printerChange}`),
      ],
    ),
    ruleHits: ["ask-words-pending"],
  },
  "ask-submit-failed": scene("Those press notes couldn't be saved. Try again.", [
    type("Notes for the printer", "Use the matte proof for the catalogue."),
    tap("Use these notes"),
  ]),
  "ask-words-inline": scene(
    { text: "Notes for the printer", valueIncludes: "Use the matte proof for the catalogue." },
    [type("Notes for the printer", "Use the matte proof for the catalogue.")],
  ),
  "attachment-failed": {
    unavailable:
      "The mobile chat thumbnail retries the failed URL once, but MessageImage renders no distinct broken-image state or retry control. The authored browser failure witness has no native equivalent.",
  },
  "attachment-loading": {
    ...scene({ text: "The new cover stock.", rendered: { host: "ActivityIndicatorView" } }),
    ruleHits: ["image-signing-pending"],
  },
  "attachments-documents": scene("Print proofs.pdf", [], finance),
  "attachments-photos": scene("Vellum sample.png", [], finance),
  "bill-batch": scene("The total is covered by a crease.", [], finance),
  "bill-keep-pending": pending("Keep all 2 that read cleanly", undefined, finance),
  "bill-keep-stale": scene(
    "These bills changed since this card was drawn: look again.",
    [tap("Keep all 2 that read cleanly")],
    finance,
  ),
  "brief-figures": scene("This visual needs a fresh copy from the studio."),
  "card-fallback": scene("The gloss version still needs a check."),
  chart: scene("Cover proofs completed"),
  "chart-as-table": scene("Show chart", [
    textWait("Print runs ready to ship"),
    tap("Show as table"),
  ]),
  "chart-complex": scene("Daily goal"),
  "choice-answered": scene(
    {
      text: "The afternoon slot is confirmed.",
      inViewport: false,
      unobscured: true,
      rendered: { text: "The afternoon slot is confirmed.", minimumHeight: 14 },
    },
    [textWait("Print job moved"), { do: "tap", target: "ax-optional-button:Scroll to end" }],
  ),
  "choice-dismissed": scene("Dismissed"),
  "choice-draft-folded": scene({
    text: "Do you approve this catalogue draft?",
    rendered: { label: "Show all", minimumHeight: 14 },
    scroll: "up",
    withoutText: ["Show less"],
  }),
  "choice-ended-question": scene("you didn't answer."),
  "choice-expired": scene("didn't answer."),
  "choice-failed": scene(
    { text: "Avalon Flow didn't take that answer.", scroll: "up", minimumHeight: 14 },
    [tap("Thursday afternoon")],
  ),
  "choice-image-failed": scene("The picture couldn't load."),
  "choice-image-shown": scene(
    {
      text: "Is this the right print colour?",
      rendered: { label: "The picture this question is about", minimumHeight: 60 },
    },
    [],
    finance,
  ),
  "choice-money-recorded": scene("The CAD 72.00 studio print payment is now in Receipts."),
  "choice-open": scene(option("Thursday afternoon")),
  "choice-pending": pending("Thursday afternoon", [
    textWait("Thursday afternoon"),
    tap("Thursday afternoon"),
  ]),
  "choice-stale": scene("This question is already settled.", [tap("Thursday afternoon")]),
  "choice-dismiss-pending": pending("Dismiss this question without choosing"),
  "choice-undismiss-pending": pending("Undo dismiss and show the question again"),
  "country-choice-saving": pending("Save", [tap("Use Canada?"), tap("Save")]),
  "country-closed": scene({ text: "Rhea Kapoor chose Canada.", scroll: "up" }),
  "country-failed": scene("Couldn't save the country.", [tap("Not now")]),
  "country-open": scene({
    ...option("Choose a country"),
    enabled: true,
    withoutText: ["Couldn't save the country.", "Rhea Kapoor chose Canada."],
  }),
  "country-reader-only": scene("This phone can't answer here", [], fixtureChat),
  "country-saving": pending("Not now"),
  digest: scene("Morning brief"),
  "doc-card-copy": copied("Paper catalogue release notes"),
  "doc-card-copy-long": {
    ...scene({ type: "Button", rendered: { text: "Text copied", minimumHeight: 14 } }, [
      renderedTap("Copy text"),
    ]),
    ruleHits: ["long-draft-version"],
  },
  "doc-draft-send-pending": {
    ...scene(
      { text: "Workshop announcement", rendered: { label: "Sending…" } },
      [textWait("Workshop announcement"), renderedTap("Send to Rhea Kapoor")],
      fixtureChat,
    ),
    ruleHits: ["draft-sent-up-hung"],
  },
  "draft-page-streaming": scene("Leave the signed control copy"),
  "draft-streaming": scene("I’ve compared the matte finish"),
  "edited-deleted": scene("Message deleted"),
  "group-expanded": scene(
    {
      text: "When should the workshop collect the cover proofs?",
      expanded: true,
      rendered: {
        text: "Rhea asked the printer to hold the window through Thursday.",
        minimumHeight: 14,
      },
    },
    reveal("When should the workshop collect the cover proofs?"),
  ),
  "mail-editor-closed": {
    ...scene(
      {
        text: "This card closed while you were editing",
        scroll: "down",
        alongside: [{ text: "Discard edits" }],
      },
      mailEdit("Please leave the proof inside the sample envelope."),
    ),
  },
  "mail-editor-review-sender": {
    ...scene(
      {
        text: "accounts@ambermill.example",
        scroll: "down",
        alongside: [{ text: "Send edited mail" }],
      },
      [
        ...mailEdit("We will meet you at the studio counter."),
        tap("Save"),
        textWait("The sender changed. Check the address above Send again."),
      ],
    ),
    ruleHits: ["save-editor-stale"],
  },
  "mail-rule-turn-on-pending": pending("Turn on"),
  "memory-undo-failed": scene(
    "This note changed again. Open Memory to review the latest version.",
    [tap("Undo: Remembered: Use matte paper for the proof")],
  ),
  "message-link-unresolved": scene("Unlisted proof schedule"),
  "message-local-time": scene("your time"),
  "message-long": scene({
    text: "Swipe the table sideways to see all of it",
    scroll: "down",
    minimumHeight: 14,
  }),
  "message-references": scene("Changed W-2"),
  "money-check-superseded": scene("A newer check is below.", [], finance),
  "reaction-menu": scene(option("React party"), [
    hold("The printer confirmed Thursday afternoon."),
    tap("More reactions"),
  ]),
  reactions: scene("party, 1"),
  "relay-page": scene("Should we set aside a sample for Friday?"),
  "relay-teammate": scene("Sent by Rhea Kapoor", [], fixtureChat),
  "relay-discussion": scene("See how they got there"),
  "relay-expanded": {
    unavailable:
      "The native KinRelayBubble renders an ordinary relayed reply's whole body without a fold or expand control; there is no distinct expanded pose.",
  },
  "reminder-change-pending": pending("Change this with your agent"),
  "reminder-done-pending": pending("Mark this reminder done"),
  "reminder-refused": scene("Try again", [tap("Mark this reminder done")]),
  "reply-failed": scene({
    ...option("Retry. Sends your last message again."),
    alongside: [{ text: "Chief of staff stopped before sending a reply.", inViewport: true }],
  }),
  "reply-footer-standalone": scene("Changed W-2"),
  rtl: scene("النسخة الجديدة جاهزة للمراجعة."),
  "send-edited-mail-pending": withRuleHit(
    scene(
      {
        text: "Sending…",
        rendered: { host: "ActivityIndicatorView" },
      },
      [
        tap("Edit"),
        type("Mail message", "Please leave the signed cover at the desk."),
        tap("Send edited mail"),
      ],
    ),
    "send-edited-mail-hung",
  ),
  "send-mail-details": scene({
    text: "Print invoice INV-1.pdf",
    scroll: "up",
    rendered: {
      text: "The company has no bank details yet, so this invoice doesn't say how to pay. Add them in Settings → Company details, then make its PDF again.",
      minimumHeight: 15,
    },
  }),
  "send-mail-edit": scene(option("Discard edits"), [tap("Edit")]),
  "send-mail-failed": scene({
    text: "The studio mailbox disconnected. Reconnect it and try again.",
    scroll: "up",
    minimumHeight: 14,
  }),
  "send-mail-from": scene("Ambermill Accounts", [tap("Change")]),
  "send-mail-saving": withRuleHit(
    scene(
      {
        text: "Saving…",
        rendered: { host: "ActivityIndicatorView" },
      },
      [
        tap("Edit"),
        type("Mail message", "Please have the matte proof ready after 4:00 on Thursday. Thanks!"),
        tap("Save"),
      ],
    ),
    "save-mail-edit-pending",
  ),
  "send-mail-sender-pending": {
    ...scene(
      {
        text: "Change",
        type: "Button",
        rendered: { host: "ActivityIndicatorView" },
      },
      [tap("Change"), tap("Ambermill Accounts <accounts@ambermill.example>")],
    ),
    ruleHits: ["pick-mail-sender-hung"],
  },
  "send-mail-risk": scene("I've checked the sent mail"),
  "send-mail-sending": scene({
    text: "Sending",
    scroll: "up",
    rendered: { text: "Sending", minimumHeight: 14 },
  }),
  "send-mail-sent": scene({ text: "Email sent", scroll: "up" }),
  "social-action-refused": withRuleHit(
    scene(
      {
        text: "The announcement could not be removed. Check the draft before trying again.",
        minimumHeight: 14,
        rendered: {
          text: "The announcement could not be removed. Check the draft before trying again.",
          minimumHeight: 14,
        },
      },
      reveal("Remove"),
    ),
    "remove-post-refused",
  ),
  "social-action-stale": withRuleHit(
    scene({ text: "This card changed", minimumHeight: 14 }, [tap("Remove")]),
    "remove-post-stale",
  ),
  "social-client-ok-pending": scene({ text: "Lumen Grove said OK", enabled: false }, [
    { do: "tap", target: 'label="Lumen Grove said OK" role="switch"' },
  ]),
  "social-delivery": scene("The account stopped responding. Try again."),
  "social-confirm-pending": pending("Confirm 1 post"),
  "social-pack-mark-pending": pending("I posted it"),
  "social-pack-posted": scene("Posted"),
  "social-photo-missing": scene("Paper swatch.png"),
  "social-preview-pending": pending("Make a preview to send the client"),
  "social-proposed": scene("Waiting for Confirm"),
  "social-remove-pending": pending("Remove"),
  "social-scheduling": scene("Cancelling…"),
  "statement-confirm-pending": pending("Confirm all 1", undefined, finance),
  "statement-forget-pending": pending("Forget the password", undefined, finance),
  "statement-forget-refused": scene(
    "The saved password could not be removed.",
    [tap("Forget the password")],
    finance,
  ),
  "statement-locked": scene("is password-protected", [], finance),
  "statement-opening": pending(
    "Open",
    [
      type("Password for Mockup Press account - November.pdf", "fictional press password"),
      tap("Open"),
    ],
    finance,
  ),
  "statement-paged": scene(
    { text: "Show 6 more of 6", type: "Button", scroll: "down" },
    [...reveal("Not matched")],
    finance,
  ),
  "statement-partial-undo-pending": pending("Undo the 1 row recorded before", undefined, finance),
  "statement-password-refused": scene(
    "That password did not open this statement.",
    [
      type("Password for Mockup Press account - November.pdf", "incorrect fictional password"),
      tap("Open"),
    ],
    finance,
  ),
  "statement-reread-pending": pending("Read again", undefined, finance),
  "statement-review": scene("Transfer from Lumen Grove", [], finance),
  "statement-undo-pending": pending("Undo this statement", undefined, finance),
  "stop-failed": scene(option("Try stopping again"), [tap("Stop Chief of staff")]),
  "stop-pending": pending("Stopping…", [tap("Stop Chief of staff")]),
  "stop-ready": scene(option("Stop Chief of staff")),
  "suggestion-progress": scene("Suggestion, not sent yet"),
  "task-thread-unknown": unknownThread,
  "task-unpaired-environment": unknownThread,
  "team-discussion-closed": scene("talked it over", [], fixtureChat),
  "team-discussion-open": scene("are still talking it over", [], fixtureChat),
  "team-draft-author": scene("The matte proof is at reception", [], fixtureChat),
  "team-mention-menu": scene(
    option("Ask Finance"),
    [type("Message Team room", "@Fin")],
    fixtureChat,
  ),
  "team-stop-menu": scene("Stop all", [tap("Stop")], fixtureChat),
  "teammate-reply": scene(
    "The cover proofs are ready at the north desk.",
    reveal("Arjun Rao"),
    "kin",
  ),
  "system-agents-link": scene("Open agents"),
  "system-open-links": scene("Open the discussion"),
  "visual-allow-confirm": scene(
    {
      text: "Allow this host for every visual?",
      alongside: [option("Allow for every visual"), option("Cancel")],
    },
    allowVisual,
  ),
  "visual-allow-pending": {
    ...scene("Allowing…", [...allowVisual, allowVisualForAll]),
    ruleHits: ["visual-allow-hung"],
  },
  "visual-allow-refused": scene("The team does not allow this host.", [
    ...allowVisual,
    allowVisualForAll,
  ]),
  "visual-blocked-host": scene("This visual asks to load from print-previews.example"),
  "visual-download-rejected": scene("Couldn't save this file", [
    textWait("Download swatch"),
    tap("Download swatch"),
  ]),
  "visual-failed": scene("Couldn't load this visual."),
  "visual-full-screen": scene(
    {
      ...option("Close"),
      alongside: [
        { text: "Press pickup timeline" },
        { text: "Thursday at the workshop", type: "StaticText", inViewport: true },
      ],
      rendered: { host: "RNCWebView", minimumHeight: 150 },
    },
    [textWait("Full screen"), { do: "tap", target: 'label="Full screen" role="button"' }],
  ),
  "visual-gone": scene("This visual is no longer available.", [
    textWait("Couldn't load this visual."),
    tap("Try again"),
  ]),
  "visual-inline-sensitive": scene("Bring the signed proof to the counter first."),
  "visual-loading": {
    ...scene({
      text: "Print pickup schedule",
      rendered: { host: "ActivityIndicatorView" },
      withoutText: ["Couldn't load this visual.", "Full screen"],
    }),
    ruleHits: ["visual-signing-pending"],
  },
  "visual-open-link": scene({ text: "Open this link?", alongside: [option("Cancel")] }, [
    textWait("Workshop collection notes"),
    tap("Workshop collection notes"),
  ]),
  "visual-shown": scene("Thursday at the workshop"),
  "wait-choice-menu": scene(
    {
      ...option("Send now"),
      alongside: [
        {
          ...option("Send after the reply, Stays on this device until the agent replies"),
          inViewport: true,
        },
      ],
    },
    [type(composer, "Set aside the cover samples."), hold("Choose how to send this message")],
  ),
  "withdrawn-teammate": scene("withdrew a message", [], fixtureChat),
  "withdrawn-owner": scene("Pick up the mockups at nine.", [tap("Show what it said")]),
};
