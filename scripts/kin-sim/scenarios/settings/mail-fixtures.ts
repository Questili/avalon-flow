import { kinMailRuleMatchLine, KinMailRule } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ORG } from "../../../kin-verify/instance.ts";
import type { SimRule, SimScenario } from "../../types.ts";
import { answer, tap } from "./fixtures.ts";

const decodeMailboxes = Schema.decodeUnknownSync(
  Schema.Struct({
    connections: Schema.Array(
      Schema.Struct({ accountLabel: Schema.NullOr(Schema.String), connectionId: Schema.String }),
    ),
  }),
);
const decodeLeads = Schema.decodeUnknownSync(
  Schema.Struct({
    leads: Schema.Array(
      Schema.Struct({ agentId: Schema.String, ownerChatId: Schema.String, name: Schema.String }),
    ),
  }),
);

const makeRule = Schema.decodeUnknownSync(Schema.toCodecJson(KinMailRule));
const wireRule = Schema.encodeSync(Schema.toCodecJson(KinMailRule));
const firstMatch = {
  from: [{ address: "invoices@paper.example" }],
  subjectHas: ["monthly statement"],
  withFile: true,
  classes: null,
} as const;

export const openRule = tap(`Open rule: ${kinMailRuleMatchLine(firstMatch)}`);
export const mailRulesPage = "connections&at=kin-mail-rules";
export const mailRulesPhone = "Settings → Mail rules";
export const mailRulePhone = `${mailRulesPhone} → ${kinMailRuleMatchLine(firstMatch)}`;
export const ruleTask = "Review the incoming paper catalogue invoice and draft a matching note.";

type RuleState = "on" | "paused" | "removed" | "proposed";
type Setup = NonNullable<SimScenario["setup"]>;

export function mailFixture(
  options: {
    readonly state?: RuleState;
    readonly count?: number;
    readonly missingLead?: boolean;
    readonly extra?: ReadonlyArray<SimRule>;
  } = {},
): Setup {
  return async (sim) => {
    const [mail, people] = await Promise.all([
      sim.rpc("owner", "kin.connections.list"),
      sim.rpc("owner", "kin.leads.list"),
    ]);
    const mailbox = decodeMailboxes(mail).connections.find(
      (entry) => entry.accountLabel === "accounts@ambermill.example",
    );
    const chief = decodeLeads(people).leads.find((lead) => lead.name === "Chief of staff");
    if (mailbox === undefined || chief === undefined)
      throw new Error("Mail-rule scenarios require the Ambermill lifecycle seed");

    const start = Date.parse("2026-12-01T09:00:00Z");
    const { state = "on", count = 1 } = options;
    const rows = Array.from({ length: count }, (_, index) =>
      wireRule(
        makeRule({
          orgId: ORG,
          connectionId: mailbox.connectionId,
          ruleId: `settings-paper-rule-${index + 1}`,
          match:
            index === 0
              ? firstMatch
              : {
                  ...firstMatch,
                  subjectHas: [`monthly statement for paper catalogue line ${index + 1}`],
                },
          wordingChanged: false,
          what: ruleTask,
          agentId: options.missingLead === true ? "settings-retired-lead" : chief.agentId,
          chatId: chief.ownerChatId,
          saidBy: "settings-ambermill-owner",
          setterName: "Rhea Kapoor",
          state,
          pausedWhy: state === "paused" ? "person" : null,
          monthlyCap: 25,
          month: "2026-12",
          fired: 0,
          atLimit: false,
          lastWakeAt: null,
          createdAt: start,
          updatedAt: start,
        }),
      ),
    );
    const active = answer("kin.mailRules.list", { rules: state === "removed" ? [] : rows });
    const removed = answer("kin.mailRules.list", { rules: state === "removed" ? rows : [] });
    await sim.setRules([
      ...(options.extra ?? []),
      {
        ...removed,
        id: `${removed.id}.removed`,
        match: { ...removed.match, payloadContains: { removed: true } },
      },
      active,
    ]);
  };
}
