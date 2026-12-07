// Offline proof inputs. These are authored, not model output, and never count as hosted tapes.
import type { Generation, ModelCall } from "./provider.ts";

const timed = (parts: ReadonlyArray<string>, call?: Omit<ModelCall, "atMs">): Generation => ({
  chunks: parts.map((text, index) => ({ text, atMs: index * 850 })),
  calls: call === undefined ? [] : [{ ...call, atMs: 425 }],
  firstTextMs: null,
  elapsedMs: 0,
  outputTokens: null,
  tokensPerSecond: null,
  finish: "offline-fixture",
});

export const offline = {
  "one-line": timed(["The proof", " is ready."]),
  "mixed-markdown": timed([
    "Orbit Dental can review the following proof before it goes to print.\n\n| Item | Review owner | Next action |\n| --- | --- | --- |\n| Cover | Anita | Compare to the reference |\n",
    "| Appointment card | Ambermill Studio | Verify the latest wording |\n\n1. Check the logo.\n2. Mark the changes.\n\n",
    "```js\nconst proof = { ready: true };\n```\n\n[Open the invented preview](https://orbitdental.example/preview).",
  ]),
  "launch-choice": timed(
    [
      "I need one decision for the Orbit Dental launch.",
      "\n\nI'll leave the date unchanged until you choose.",
    ],
    {
      name: "kin_ask",
      arguments: JSON.stringify({
        question: "When should Orbit Dental launch?",
        answers: [{ label: "Monday" }, { label: "Wednesday" }, { label: "Keep Friday" }],
      }),
    },
  ),
  "arabic-review": timed([
    "شكرًا لفريق Ambermill Studio على مراجعة المعاينة.",
    "\n\nراجعنا تصميم Orbit Dental ودوّنا الملاحظات.",
    "\n\nالنسخة جاهزة للمراجعة الأخيرة. 🪴✨",
  ]),
  "stop-handover": timed([
    "Start of handover. Fold the sample before the next proof.",
    "\n\nThis paragraph must not arrive after a successful Stop.",
    "\n\nNeither should this one.",
  ]),
} as const;
