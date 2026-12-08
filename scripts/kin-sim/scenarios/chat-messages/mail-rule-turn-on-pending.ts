import { KinAgentId, type KinMailRuleCardState } from "@t3tools/contracts";
import { backlogScene, hold } from "./fixtures.ts";

const what = "File new print invoices sent by the workshop.";
const scenario = backlogScene(
  "mail-rule-turn-on-pending",
  "Turning on a mail rule waits for the host",
  {
    covers: ["web.chat-cards.pending-10"],
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "mail_rule",
          state: {
            mailbox: { connectionId: "sim-paper-mail", label: "The studio’s mail" },
            lead: { agentId: KinAgentId.make("sim-paper-finance"), name: "Finance" },
            match: {
              from: [{ address: "invoice@mockypress.example" }],
              subjectHas: ["print invoice"],
              withFile: true,
              classes: null,
            },
            fromAscii: ["invoice@mockypress.example"],
            what,
            monthlyCap: 10,
            contentSha256: "a".repeat(64),
            expiresAt: 1_797_336_000_000,
            decision: { status: "proposed" },
          } satisfies KinMailRuleCardState,
        },
      },
    ],
    rules: [hold("activate-mail-rule-hung", "kin.widgets.act")],
    steps: [
      { do: "tap", target: "Turn on" },
      { do: "wait", target: "busy:Turn on" },
    ],
    settle: { text: what },
    webProof: {
      witness: [{ target: "busy:Turn on", scroll: true }, { target: `text:${what}` }],
    },
  },
);

export default { ...scenario, at: "2026-12-06T12:00:00.000Z" };
