import {
  KinBudgetLimits,
  KinPersonQuietHours,
  ModelSelection,
  type KinOrgId,
} from "@t3tools/contracts";
import { kinVisualHost } from "@t3tools/shared/kinVisual";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { mailRuleContentHash } from "../arrivals/ruleContent.ts";
import { mailRuleMatchJson } from "../arrivals/ruleDraft.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { readCompanySettings } from "../companySettings/KinCompanySettings.ts";
import {
  isOwnService,
  liveConnections,
  peopleMailboxes,
  sendAsOf,
  toolsOf,
} from "../connections/ConnectionRows.ts";
import { KinFiles, type FilesActor } from "../files/KinFiles.ts";
import { guardRows, knownRepos, watchRow } from "../github/githubWatchStore.ts";
import { teamAgent } from "../lead/LeadAccess.ts";
import { liveLimits } from "../lead/Reach.ts";
import { shellFor } from "../shell/listSections.ts";
import { accountsOf, ownerLevelGroups } from "../social/rows.ts";
import * as Spaces from "../spaces/KinSpaces.ts";
import { KIN_DEFAULT_QUIET_HOURS } from "../triggers/quietHours.ts";
import * as BillSenders from "./billMail/billSenders.ts";
import * as ChatPromises from "./chatPromises.ts";
import { iso, readOwnerZone } from "./recordRows.ts";
import * as BankSenderRows from "./statements/bankSenderRows.ts";
import { KIN_OWNER_LEVEL } from "./teamView.ts";

const PAGE = 200;
const decodeQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(KinPersonQuietHours));
const decodeLimits = Schema.decodeUnknownOption(Schema.fromJsonString(KinBudgetLimits));
const decodeModel = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const decodeMatch = Schema.decodeUnknownOption(mailRuleMatchJson);

const nameMaps = Effect.fn("KinExport.nameMaps")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const people = new Map(
    (yield* sql<{ id: string; name: string }>`SELECT person_id AS id, display_name AS name
      FROM kin_people WHERE org_id = ${orgId}`).map((row) => [row.id, row.name] as const),
  );
  const agents = new Map(
    (yield* sql<{ id: string; name: string }>`SELECT agent_id AS id, display_name AS name
      FROM kin_agents WHERE org_id = ${orgId}`).map((row) => [row.id, row.name] as const),
  );
  return { people, agents };
});

/** Company settings visible to the exporting owner; other people's personal bar pins and agent instructions stay out. */
export const settingsFor = (viewer: PersonIdentity, missing: Array<string>) => {
  let reportedBar = false;
  return Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orgId } = viewer;
      const out: Array<{ row: unknown; text: string }> = [];

      const { zone, source } = yield* readOwnerZone(orgId);
      const [trigger] = yield* sql<{ quiet: string }>`SELECT quiet_hours_json AS quiet
        FROM kin_trigger_settings WHERE org_id = ${orgId}`;
      const quietHours = Option.getOrElse(decodeQuiet(trigger?.quiet), () => ({
        ...KIN_DEFAULT_QUIET_HOURS,
      }));
      out.push({
        row: { kind: "clock", timeZone: zone, fromHost: source !== "stored", quietHours },
        text: `Clock: ${zone}${source === "stored" ? "" : " (host default)"} · Quiet hours: ${quietHours.from}–${quietHours.to}`,
      });

      const { current } = yield* readCompanySettings(orgId);
      const companyPairs = Object.entries(current.values)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ");
      out.push({
        row: { kind: "company", values: current.values },
        text: `Company settings: ${companyPairs}`,
      });

      const shell = yield* shellFor(orgId, KIN_OWNER_LEVEL);
      for (const section of shell.sections) {
        out.push({
          row: { kind: "section", ...section },
          text: `Section ${section.id}: ${section.on ? "on" : "off"}${section.name ? ` (${section.name})` : ""}${section.dock === undefined ? "" : section.dock ? " · docked" : " · undocked"}`,
        });
      }

      // Spaces.listForExport uses Bar.forViewerExport: team + viewer's own pins, skipping unreadable ones.
      const { bar, skippedBarPins } = yield* Spaces.listForExport([viewer], orgId);
      if (skippedBarPins > 0 && !reportedBar) {
        reportedBar = true;
        missing.push(
          `settings/bar  ${skippedBarPins} unreadable bar ${skippedBarPins === 1 ? "pin was" : "pins were"} skipped`,
        );
      }
      out.push({
        row: { kind: "bar", team: bar.team.tabs, personal: bar.personal.tabs },
        text: `Bar pins: team=${(bar.team.tabs ?? []).join(", ") || "(default)"}; personal=${(bar.personal.tabs ?? []).join(", ") || "(default)"}`,
      });

      const [budget] = yield* sql<{ limits: string }>`SELECT limits_json AS limits
        FROM kin_budget_limits WHERE org_id = ${orgId}`;
      const limits = Option.getOrUndefined(decodeLimits(budget?.limits));
      if (limits !== undefined) {
        out.push({
          row: { kind: "budgetLimits", ...limits },
          text: `Daily work limits: lead=${limits.leadUnits ?? "none"}, worker=${limits.workerUnits ?? "none"}, teammates=${limits.teammateUnits ?? "none"}`,
        });
      }

      const [pic] = yield* sql<{
        monthlyLimit: number | null;
        model: string | null;
        keySavedAt: number | null;
      }>`SELECT monthly_limit AS "monthlyLimit", model, key_saved_at AS "keySavedAt"
        FROM kin_picture_settings WHERE org_id = ${orgId}`;
      if (pic !== undefined) {
        const keyConfigured = pic.keySavedAt !== null;
        out.push({
          row: {
            kind: "pictures",
            monthlyLimit: pic.monthlyLimit,
            model: pic.model,
            keyConfigured,
          },
          text: `Pictures: model=${pic.model ?? "default"}, monthlyLimit=${pic.monthlyLimit ?? "none"}, key=${keyConfigured ? "configured" : "not set"}`,
        });
      }

      const [defaults] = yield* sql<{
        model: string;
        scout: string | null;
      }>`SELECT models_json AS model, scout_model_json AS scout
        FROM kin_agent_defaults WHERE org_id = ${orgId}`;
      const teamAgentId = yield* teamAgent(orgId);
      const { people, agents } = yield* nameMaps(orgId);
      const defaultModel = Option.getOrNull(decodeModel(defaults?.model));
      const scoutModel = Option.getOrNull(decodeModel(defaults?.scout ?? undefined));
      const teamAgentName = teamAgentId === null ? null : (agents.get(teamAgentId) ?? teamAgentId);
      if (defaultModel !== null || scoutModel !== null || teamAgentName !== null) {
        out.push({
          row: { kind: "agentDefaults", defaultModel, scoutModel, teamAgent: teamAgentName },
          text: `Agents: default=${defaultModel ? `${defaultModel.instanceId}/${defaultModel.model}` : "none"}, scout=${scoutModel ? `${scoutModel.instanceId}/${scoutModel.model}` : "default"}, teamAgent=${teamAgentName ?? "none"}`,
        });
      }

      const instructions = yield* sql<{
        agentId: string;
        body: string;
        updatedAt: number;
      }>`SELECT agent_id AS "agentId", body, updated_at AS "updatedAt"
        FROM kin_agent_instructions
        WHERE org_id = ${orgId} AND person_id = ${viewer.personId} AND trim(body) <> ''
        ORDER BY agent_id`;
      for (const one of instructions) {
        const agent = agents.get(one.agentId) ?? one.agentId;
        out.push({
          row: {
            kind: "agentInstructions",
            agentId: one.agentId,
            agent,
            body: one.body,
            updatedAt: iso(one.updatedAt),
          },
          text: `Agent instructions (${agent}): ${one.body}`,
        });
      }

      const visualHosts = (yield* sql<{ host: string }>`SELECT host FROM kin_visual_hosts
        WHERE org_id = ${orgId} ORDER BY host`).flatMap((row) =>
        kinVisualHost(row.host) === row.host ? [row.host] : [],
      );
      const [sealed] = yield* sql`SELECT 1 FROM kin_visual_seal WHERE org_id = ${orgId}`;
      if (visualHosts.length > 0 || sealed !== undefined) {
        out.push({
          row: { kind: "visuals", sealed: sealed !== undefined, allowedHosts: visualHosts },
          text: `Visuals: sealed=${sealed !== undefined}, allowedHosts=${visualHosts.join(", ") || "none"}`,
        });
      }

      const recipeDefaults = yield* sql<{ list: string; recipe: string }>`SELECT list, recipe
        FROM kin_recipe_defaults WHERE org_id = ${orgId} ORDER BY list`;
      for (const one of recipeDefaults) {
        out.push({
          row: { kind: "docDefault", list: one.list, recipe: one.recipe },
          text: `Doc default ${one.list}: ${one.recipe}`,
        });
      }

      const nameOf = (kind: "agent" | "person", id: string) =>
        kind === "agent" ? (agents.get(id) ?? id) : (people.get(id) ?? id);
      for (const limit of yield* liveLimits(orgId)) {
        const one = nameOf(limit.oneKind, limit.oneId);
        const other = nameOf(limit.otherKind, limit.otherId);
        out.push({
          row: {
            kind: "reachLimit",
            one: { kind: limit.oneKind, name: one },
            other: { kind: limit.otherKind, name: other },
            setAt: iso(limit.setAt),
          },
          text: `Reach limit: ${one} ↔ ${other}`,
        });
      }

      return Stream.fromIterable(out);
    }),
  );
};

/** Connected services without tokens, keys, auth headers, raw URLs, or service IDs. */
export const connectionsFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orgId } = viewer;
      const { people } = yield* nameMaps(orgId);
      const out: Array<{ row: unknown; text: string }> = [];

      for (const row of yield* liveConnections(orgId)) {
        const tools = (yield* toolsOf(orgId, row.connectionId))
          .filter((tool) => tool.removedAt === null)
          .map(({ name, mode, suggestedMode }) => ({ name, mode, suggestedMode }));
        const sendAs = sendAsOf(row).map(({ address, name, isDefault }) => ({
          address,
          name,
          isDefault,
        }));
        const item = {
          kind: "connection" as const,
          label: row.label,
          preset: row.preset,
          connectionKind: row.kind,
          urlHost: row.urlHost,
          auth: row.auth,
          reach: row.reach,
          ...(row.kind === "remote" ? { teammatesAllowed: row.teammatesAllowed !== 0 } : {}),
          state: row.state,
          paused: row.pausedAt !== null,
          accountLabel: row.accountLabel,
          note: row.note,
          ...(sendAs.length > 0 ? { sendAs } : {}),
          ...(tools.length > 0 ? { tools } : {}),
          createdAt: iso(row.createdAt),
          updatedAt: iso(row.updatedAt),
          lastOkAt: row.lastOkAt === null ? null : iso(row.lastOkAt),
        };
        out.push({
          row: item,
          text: [
            `# ${row.label} (${row.state}${row.pausedAt === null ? "" : ", paused"})`,
            [row.preset, row.urlHost, row.accountLabel].filter(Boolean).join(" · "),
            row.note,
            tools.length > 0 && `Tools: ${tools.map((t) => `${t.name}=${t.mode}`).join(", ")}`,
          ]
            .filter(Boolean)
            .join("\n"),
        });
      }

      // Mirrors KinConnections.view: own key services expose label/preset/host/keyed/state (never account);
      // mailbox rows expose preset/account/state (never contents or notes).
      for (const row of yield* peopleMailboxes(orgId)) {
        const person = people.get(row.personId!) ?? row.personId!;
        const ownService = isOwnService(row);
        const item = ownService
          ? {
              kind: "personConnection" as const,
              person,
              preset: row.preset,
              label: row.label,
              host: row.urlHost,
              keyed: row.auth === "key",
              state: row.state,
            }
          : {
              kind: "personConnection" as const,
              person,
              preset: row.preset,
              account: row.accountLabel,
              state: row.state,
            };
        out.push({
          row: item,
          text: ownService
            ? `${person}: ${row.label} (${row.urlHost}, ${row.state})`
            : `${person}: ${row.accountLabel ?? row.preset ?? "mailbox"} (${row.state})`,
        });
      }

      for (const group of yield* ownerLevelGroups(orgId)) {
        const accounts = accountsOf(group).map(({ platform, name, handle }) => ({
          platform,
          name,
          handle,
        }));
        out.push({
          row: { kind: "social", for: group.label, profileName: group.profileName, accounts },
          text: [
            `# Social: ${group.label}${group.profileName ? ` (${group.profileName})` : ""}`,
            ...accounts.map((a) => `  ${a.platform}: ${a.name} ${a.handle ?? ""}`.trimEnd()),
          ].join("\n"),
        });
      }

      const gh = yield* watchRow(orgId);
      if (gh !== undefined) {
        const known = yield* knownRepos(orgId);
        const prefs = new Map(
          (yield* sql<{ repo: string; watched: number | null; mentions: number }>`
            SELECT repo, watched, mentions FROM kin_github_repo_prefs WHERE org_id = ${orgId} ORDER BY repo`).map(
            (p) => [p.repo, p] as const,
          ),
        );
        const triage = new Map(
          (yield* sql<{
            repo: string;
            outcome: string;
          }>`SELECT repo, outcome FROM kin_github_handled
            WHERE org_id = ${orgId} AND number = 0 AND trigger_key >= 'triage-from:' AND trigger_key < 'triage-from;'`).map(
            (t) => [t.repo, t.outcome] as const,
          ),
        );
        const guards = yield* guardRows(orgId);
        const repos = known
          .map((entry) => {
            const key = entry.repo.toLowerCase();
            const pref = prefs.get(key);
            const watched = pref?.watched == null || pref.watched === 1;
            const guard = watched ? guards.get(key) : undefined;
            return {
              repo: entry.repo,
              fork: entry.fork,
              watched,
              mentions: pref?.mentions === 1,
              triage: triage.get(key) !== "off",
              ...(guard === undefined
                ? {}
                : {
                    guard: {
                      state: guard.state === "review" ? "open" : guard.state,
                      branch: guard.branch,
                      byKin: guard.byKin === 1,
                    },
                  }),
            };
          })
          .toSorted((a, b) => a.repo.localeCompare(b.repo));
        out.push({
          row: { kind: "github", login: gh.login, repos },
          text: [
            `# GitHub: ${gh.login ?? "(connected)"}`,
            ...repos.map(
              (r) =>
                `  ${r.repo}: ${r.watched ? "watched" : "off"}${r.mentions ? ", mentions" : ""}${r.guard ? `, guard=${r.guard.state}` : ""}`,
            ),
          ].join("\n"),
        });
      }

      return Stream.fromIterable(out);
    }),
  );

/** Non-removed mail rules and trusted billing/bank senders, reusing the owner-level list rules. */
export const mailRulesFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orgId, personId } = viewer;
      const out: Array<{ row: unknown; text: string }> = [];

      const rules = yield* sql<{
        ruleId: string;
        mailbox: string | null;
        matchJson: string;
        what: string;
        agent: string | null;
        setterName: string;
        contentHash: string;
        state: string;
        pausedWhy: string | null;
        monthlyCap: number;
        fired: number;
        createdAt: number;
        updatedAt: number;
      }>`SELECT r.rule_id AS "ruleId", COALESCE(c.account_label, c.label) AS mailbox,
          r.match_json AS "matchJson", r.what, a.display_name AS agent,
          COALESCE(p.display_name, '') AS "setterName", r.content_sha256 AS "contentHash",
          r.state, r.paused_why AS "pausedWhy", r.monthly_cap AS "monthlyCap", r.fired,
          r.created_at AS "createdAt", r.updated_at AS "updatedAt"
        FROM kin_mail_rules r
        JOIN kin_connections c ON c.org_id = r.org_id AND c.connection_id = r.connection_id
          AND c.person_id IS NULL
        LEFT JOIN kin_people p ON p.org_id = r.org_id AND p.person_id = r.said_by
        LEFT JOIN kin_agents a ON a.org_id = r.org_id AND a.agent_id = r.agent_id
        WHERE r.org_id = ${orgId} AND r.state <> 'removed'
        ORDER BY r.created_at, r.rule_id`;
      for (const rule of rules) {
        const match =
          mailRuleContentHash(rule.matchJson, rule.what) === rule.contentHash
            ? (Option.getOrUndefined(decodeMatch(rule.matchJson)) ?? null)
            : null;
        out.push({
          row: {
            kind: "mailRule",
            ruleId: rule.ruleId,
            mailbox: rule.mailbox,
            match,
            what: rule.what,
            agent: rule.agent,
            setterName: rule.setterName,
            state: rule.state,
            pausedWhy: rule.pausedWhy,
            monthlyCap: rule.monthlyCap,
            fired: rule.fired,
            createdAt: iso(rule.createdAt),
            updatedAt: iso(rule.updatedAt),
          },
          text: `# Mail rule (${rule.state}${rule.pausedWhy ? `, ${rule.pausedWhy}` : ""}) · ${rule.mailbox ?? ""}\n${rule.what}`,
        });
      }

      const bills = yield* BillSenders.list(orgId, personId);
      for (const row of bills.rows) {
        out.push({
          row: {
            kind: "billSender",
            address: row.address,
            name: row.name,
            state: row.state,
            seenCount: row.seenCount,
            decidedBy: row.decidedBy,
            decidedAt: row.decidedAt === null ? null : iso(row.decidedAt),
          },
          text: `Billing sender: ${row.address}${row.name ? ` (${row.name})` : ""} · ${row.state}`,
        });
      }

      for (const row of yield* BankSenderRows.list(orgId, true)) {
        const accounts = row.state === "candidate" ? row.seenAccounts : row.accounts;
        const state = row.state === "candidate" ? "waiting" : row.state;
        out.push({
          row: {
            kind: "bankSender",
            address: row.address,
            bankName: row.bankName,
            accounts,
            state,
            decidedBy: row.decidedBy,
            decidedAt: row.decidedAt === null ? null : iso(row.decidedAt),
          },
          text: `Bank sender: ${row.address} (${row.bankName}, endings ${accounts.join(", ")}) · ${state}`,
        });
      }

      return Stream.fromIterable(out);
    }),
  );

/** The exporting owner's own chat promises, through ChatPromises.list (never another person's). */
export const promisesFor = (viewer: PersonIdentity) =>
  Stream.fromIterable(["open", "both"] as const).pipe(
    Stream.flatMap((result) =>
      Stream.paginate(undefined as number | undefined, (before) =>
        ChatPromises.list([viewer], {
          orgId: viewer.orgId,
          result,
          ...(before === undefined ? {} : { before }),
        }).pipe(
          Effect.map(({ promises, next }) => [
            promises.map((one) => ({
              row: {
                chatId: one.chatId,
                messageId: one.messageId,
                index: one.index,
                title: one.title,
                state: one.state,
              },
              text: `[${one.state}] ${one.title}`,
            })),
            next === undefined ? Option.none() : Option.some(next),
          ]),
        ),
      ),
    ),
  );

/** Files Activity / Undo history this owner can see, through KinFiles.activity. */
export const fileHistoryFor = (viewer: PersonIdentity, actor: FilesActor) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orgId } = viewer;
      // Avoid seeding an empty Files tree on an org with no file history yet.
      const [any] = yield* sql`SELECT 1 FROM kin_file_changes WHERE org_id = ${orgId} LIMIT 1`;
      if (any === undefined) return Stream.empty;
      const library = yield* KinFiles;
      const { people, agents } = yield* nameMaps(orgId);
      const actorName = (by: {
        readonly _tag: string;
        readonly personId?: string;
        readonly agentId?: string;
      }) =>
        by._tag === "person"
          ? (people.get(by.personId ?? "") ?? "person")
          : by._tag === "agent"
            ? (agents.get(by.agentId ?? "") ?? "agent")
            : "Avalon Flow";
      return Stream.paginate(undefined as string | undefined, (before) =>
        library
          .exportActivity(orgId, actor, {
            limit: PAGE,
            ...(before === undefined ? {} : { before }),
          })
          .pipe(
            Effect.map(({ changes }) => {
              const last = changes.at(-1);
              return [
                changes.map((one) => {
                  const by = actorName(one.by);
                  return {
                    row: {
                      id: one.id,
                      batchId: one.batchId,
                      at: one.at,
                      by,
                      op: one.op,
                      item: one.item.name,
                      kind: one.item.kind,
                      ...(one.from === undefined ? {} : { from: one.from.name }),
                      ...(one.to === undefined ? {} : { to: one.to.name }),
                      ...(one.undoneBy === undefined ? {} : { undoneBy: one.undoneBy }),
                      ...(one.broughtBack ? { broughtBack: true } : {}),
                      ...(one.undoable ? { undoable: true } : {}),
                    },
                    text: `${one.at} ${one.op} ${one.item.name} by ${by}${one.undoneBy ? ` (undone by ${one.undoneBy})` : ""}`,
                  };
                }),
                changes.length < PAGE || last === undefined ? Option.none() : Option.some(last.id),
              ] as const;
            }),
          ),
      );
    }),
  );
