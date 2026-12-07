import { CLIENT_GUARDED_RPC_SCOPES, KIN_MONEY_PARTS, WsRpcGroup } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
// @effect-diagnostics nodeBuiltinImport:off -- reads the server policy declarations, not the server runtime.
import * as NodeFS from "node:fs";
import { rpcAs } from "../../kin-verify/actors.ts";
import { ORG } from "../../kin-verify/instance.ts";
import { RpcFailure } from "../../kin-verify/rpc.ts";
import { readHost } from "../capture/host.ts";
import { readCatalogue } from "../catalogue/index.ts";
import { roles } from "../catalogue/model.ts";
import { commandRoles } from "../catalogue/policy.ts";
import type { Role } from "../types.ts";
import { assertPersona, personas } from "./seed.ts";

// Explicit safe screen reads beyond the hot reader pool. Do not infer read-only from a name:
// e.g. work.nextNumber reserves a number and watches.look may run an agent.
const otherReads = [
  "kin.access.me",
  "kin.agents.defaults",
  "kin.app.builds",
  "kin.app.requirement",
  "kin.approvals.get",
  "kin.approvals.list",
  "kin.approvals.listKeys",
  "kin.audit.list",
  "kin.audit.verify",
  "kin.bankSenders.list",
  "kin.billSenders.list",
  "kin.bills.list",
  "kin.briefs.list",
  "kin.budget.get",
  "kin.chat.history",
  "kin.chat.members",
  "kin.chat.pins",
  "kin.chat.subscribe",
  "kin.chat.working",
  "kin.chats.subscribe",
  "kin.checkIns.list",
  "kin.companySettings.get",
  "kin.connections.calls",
  "kin.connections.get",
  "kin.connections.list",
  "kin.connections.mine",
  "kin.connections.mineCalendar",
  "kin.docs.diff",
  "kin.docs.get",
  "kin.docs.history",
  "kin.docs.list",
  "kin.docs.recipes",
  "kin.docs.subscribe",
  "kin.files.activity",
  "kin.files.chips",
  "kin.files.get",
  "kin.files.list",
  "kin.files.reach",
  "kin.files.search",
  "kin.files.subscribe",
  "kin.github.app.look",
  "kin.github.connect.status",
  "kin.github.repos",
  "kin.goals.list",
  "kin.host.status",
  "kin.import.runs",
  "kin.lead.access.list",
  "kin.lead.page",
  "kin.levels.get",
  "kin.mailRules.history",
  "kin.mailRules.list",
  "kin.memory.list",
  "kin.memory.readRules",
  "kin.numbers.definitions",
  "kin.numbers.list",
  "kin.numbers.values",
  "kin.open.read",
  "kin.open.subscribe",
  "kin.orgs.list",
  "kin.people.list",
  "kin.people.listDevices",
  "kin.people.listInvites",
  "kin.people.profiles",
  "kin.pictures.get",
  "kin.push.desktopNotices",
  "kin.reach.list",
  "kin.recommendations.list",
  "kin.scheduled.get",
  "kin.scheduled.list",
  "kin.search",
  "kin.social.list",
  "kin.tasksKeys.list",
  "kin.triggers.getTimeZone",
  "kin.visuals.hosts.list",
  "kin.work.comments",
  "kin.work.companyProfile",
  "kin.work.contactList",
  "kin.work.dates",
  "kin.work.deal",
  "kin.work.dealStages",
  "kin.work.deals",
  "kin.work.entryLines",
  "kin.work.files",
  "kin.work.get",
  "kin.work.history",
  "kin.work.marketing",
  "kin.work.parties",
  "kin.work.party",
  "kin.work.project",
  "kin.work.projectPeople",
  "kin.work.projects",
  "kin.work.statementPasswords",
  "kin.work.statementRows",
] as const satisfies ReadonlyArray<keyof typeof CLIENT_GUARDED_RPC_SCOPES>;

function source(file: string) {
  return NodeFS.readFileSync(
    new URL(`../../../apps/server/src/kin/${file}`, import.meta.url),
    "utf8",
  );
}

const readerPool = /const READS = \[([\s\S]+?)\] as const/.exec(source("readRpcs.ts"))?.[1];
if (readerPool === undefined) throw new Error("Cannot locate the server's reader-pool RPC table");
const readerRpcs = [...readerPool.matchAll(/"(kin\.[\w.]+)"/g)].map((match) => match[1]!);
const ownerRefusal = /ownerOnly: ("[^"]+")/.exec(source("refusalWords.ts"))?.[1];
if (!ownerRefusal) throw new Error("Cannot locate the server's role denial");
const ownerLevelDenial: unknown = JSON.parse(ownerRefusal);

export const guardedReads = [...new Set([...readerRpcs, ...otherReads])]
  .filter((tag) => Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, tag))
  .sort();

const parameters: Readonly<Record<string, object>> = {
  "kin.money.subscribe": {
    parts: KIN_MONEY_PARTS,
  },
  "kin.approvals.get": { actionId: "sim-read-only-action" },
  "kin.asks.get": { askId: "ASK-999" },
  "kin.connections.get": { connectionId: "sim-read-only-connection" },
  "kin.connections.mineCalendar": {
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-31T00:00:00.000Z",
  },
  "kin.files.chips": { ids: ["F-999"] },
  "kin.files.get": { id: "F-999" },
  "kin.files.reach": { ids: ["F-999"] },
  "kin.mailRules.history": { ruleId: "sim-read-only-rule" },
  "kin.numbers.values": { number: "SIM-999", from: "2026-12-01", to: "2026-12-31" },
  "kin.work.comments": { beforeSeq: 100000 },
  "kin.work.contactList": { tag: "sim-read-only-tag" },
  "kin.work.dates": { from: "2026-12-01", to: "2026-12-31" },
  "kin.work.history": { key: "P-1" },
  "kin.work.statementRows": {
    statementId: "sim-read-only-statement",
    hash: "sim-read-only-hash",
    section: "unmatched",
    offset: 0,
  },
  "kin.chat.history": { beforeSeq: 100000, limit: 10 },
  "kin.files.search": { query: "Ambermill" },
  "kin.search": { text: "Ambermill" },
  "kin.work.deal": { key: "DL-1" },
  "kin.work.deals": { limit: 10 },
  "kin.work.party": { key: "C-1" },
  "kin.work.project": { key: "P-1" },
  "kin.work.projectPeople": { key: "P-1" },
  "kin.work.companyProfile": {},
  "kin.scheduled.list": { scope: "mine" },
  "kin.docs.get": { key: "D-7" },
  "kin.docs.history": { key: "D-7" },
  "kin.docs.diff": { key: "D-7", from: 1, to: 1 },
};

type AccessResult = "allowed" | "refused" | "handler-error" | "unchecked";

export function accessResult(cause: unknown): AccessResult {
  if (!(cause instanceof RpcFailure) || typeof cause.error !== "object" || cause.error === null)
    return "unchecked";
  const { _tag, reason, message } = cause.error as {
    _tag?: string;
    reason?: string;
    message?: string;
  };
  if (
    reason === "not_allowed" ||
    (_tag === "EnvironmentAuthorizationError" &&
      (message === ownerLevelDenial || message === "Only the owner can do that."))
  )
    return "refused";
  return "handler-error";
}

export async function callGuardedReads(instance: string) {
  const host = await readHost(instance);
  if ((await host.sim.state()).rules.length || (await host.sim.state()).tape.loaded)
    throw new Error("Access census must run without simulator rules or tapes");
  const catalogue = readCatalogue();
  const rows = [];
  for (const role of roles) {
    const { seed, actor } = await assertPersona(host.sim, role);
    const rpc = await rpcAs(host.instance, personas[role]);
    try {
      const [inbox] = (await rpc.call("kin.chats.subscribe", {
        orgId: ORG,
        resumeFrom: null,
      })) as [{ chats: readonly { chatId: string }[] }];
      const chatId = inbox?.chats[0]?.chatId;
      for (const method of guardedReads) {
        const contract = WsRpcGroup.requests.get(method)!;
        const guessed = {
          orgId: ORG,
          chatId,
          personId: actor.personId,
          agentId: seed.agents.chief?.agentId,
          key: "W-1",
          days: 7,
          limit: 8,
          proposalId: "sim-read-only-proposal",
          id: "sim-read-only-id",
          resumeFrom: null,
          ...parameters[method],
        };
        // Prefer the encoded input a real client would send, not a malformed-request refusal.
        const codec = Schema.toCodecJson(contract.payloadSchema as Schema.Codec<unknown, unknown>);
        const decode = Schema.decodeUnknownSync(codec);
        const encode = Schema.encodeUnknownSync(codec);
        let observed: AccessResult = "unchecked";
        let detail: string | undefined;
        let payload: unknown;
        try {
          payload = encode(decode(guessed));
        } catch (invalid) {
          detail = `No seeded input: ${String(invalid)}`;
        }
        if (detail === undefined) {
          try {
            await rpc.call(method, payload, { timeoutMs: 4000 });
            observed = "allowed";
          } catch (cause) {
            observed = accessResult(cause);
            detail = String(cause).split("\n")[0];
          }
        }
        const expected = commandRoles(method)?.includes(role) ? "allowed" : "refused";
        const claims = catalogue
          .filter(
            (entry) => entry.roleEvidence?.includes(method) && entry.roles.includes(role as Role),
          )
          .map(({ id }) => id);
        rows.push({ role, method, expected, observed, ...(detail ? { detail } : {}), claims });
      }
    } finally {
      rpc.close();
    }
  }
  return {
    rows,
    mismatches: rows.filter(
      ({ observed, expected }) =>
        (observed === "allowed" || observed === "refused") && observed !== expected,
    ),
    unresolved: rows.filter(
      ({ observed }) => observed === "unchecked" || observed === "handler-error",
    ),
  };
}

if (import.meta.main) {
  const name = process.argv[2];
  if (!name || process.argv.length !== 3) throw new Error("Usage: reads.ts <isolated-instance>");
  const ledger = await callGuardedReads(name);
  process.stdout.write(JSON.stringify(ledger, null, 2) + "\n");
  if (ledger.mismatches.length || ledger.unresolved.length) process.exitCode = 1;
}
