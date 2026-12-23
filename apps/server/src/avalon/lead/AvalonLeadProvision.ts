import { capText } from "../text.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonLead,
  AvalonLeadCharter,
  AvalonLeadDomain,
  AvalonLeadIntro,
  avalonCharacterSeat,
  type AvalonLeadAccessResult,
  type AvalonLeadContact,
  type AvalonLeadProfile,
  type AvalonReachListResult,
  type AvalonReachParty,
  AVALON_LEAD_TRACKING_CAP,
  AvalonLeadTracking,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRoleTags,
  type ModelSelection,
  type ProjectId,
  type ServerSettings,
  type TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { toPersistenceDecodeError, toPersistenceSqlError } from "../../persistence/Errors.ts";
import { ServerSettingsService, layer as serverSettingsLayer } from "../../serverSettings.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import {
  AvalonIdentity,
  AvalonIdentityConfig,
  type PersonIdentity,
} from "../chat/AvalonIdentity.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { modelChangeNotice } from "../dreaming/dreamModel.ts";
import * as Memory from "../memory/Memory.ts";
import { AvalonPresence, syncQueued } from "../reply/AvalonPresence.ts";
import { isOwnerHimself, ownerLevelSql, ownsAgent } from "../people/AvalonAccess.ts";
import { holders, holds } from "../people/handoverRows.ts";
import { directChatWith } from "../triggers/deferralOrigin.ts";
import { closeDirect, setPeoplePair } from "./directClose.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import * as AvalonLevels from "./AvalonLevels.ts";
import { AvalonStop } from "./AvalonStop.ts";
import * as Retirement from "./Retirement.ts";
import { tracked } from "./tracked.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { readSpaceWaits } from "../spaceEngine/waits/query.ts";
import { timeIn } from "../work/money.ts";
import { fieldDateAt, ownerZone } from "../work/recordRows.ts";
import { checkLeadNoticeNow } from "../hostBackup.ts";
import * as LeadAccess from "./LeadAccess.ts";
import * as Reach from "./Reach.ts";
import {
  companyDefaultModel,
  encodeLeadModel,
  isDevServer,
  driverOf,
  findProviderModel,
  leadProviderProblem,
  modelLabel,
} from "./leadModels.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";
import {
  ProviderRegistry,
  shouldRetainMissingProviderModels,
} from "../../provider/ProviderRegistry.ts";
import { ServerConfig } from "../../config.ts";
import {
  readProviderStatusCache,
  resolveProviderStatusCachePath,
} from "../../provider/providerStatusCache.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";

export class AvalonLeadProvisionError extends Schema.TaggedError<AvalonLeadProvisionError>()(
  "AvalonLeadProvisionError",
  {
    reason: Schema.Literals([
      "not_owner",
      "unknown_project",
      "no_models",
      "not_found",
      "retired",
      "conflict",
      "unsupported_model",
      // The owner would be left with no agent to talk to.
      "last_agent",
    ]),
    message: Schema.String,
  },
) {
  // The CLI prints the message; a refusal is an answer, not a crash.
  override readonly [Runtime.errorReported] = false;
}

/** Who asked to create or manage a company agent. */
export type LeadCreator =
  | { readonly _tag: "session"; readonly session: AuthenticatedSession }
  | { readonly _tag: "person"; readonly personId: AvalonPersonId };
/** Who retires or restores one: a person, or the host's own command, which acts as its owner. */
export type LeadActor = LeadCreator | { readonly _tag: "host" };

export const LeadSummary = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: Schema.String,
  domain: AvalonLeadDomain,
  charter: AvalonLeadCharter,
  intro: AvalonLeadIntro,
  roleTags: Schema.fromJsonString(AvalonRoleTags),
  level: AvalonLead.fields.level,
  ownerPersonId: AvalonPersonId,
  createdByPersonId: Schema.NullOr(AvalonPersonId),
  ownerChatId: AvalonChatId,
  model: Schema.fromJsonString(AvalonLead.fields.model),
  workerProjects: Schema.fromJsonString(AvalonLead.fields.workerProjects),
  retiredAt: Schema.NullOr(Schema.String),
  retiredByPersonId: Schema.NullOr(AvalonPersonId),
  pausedAt: Schema.NullOr(Schema.String),
});
export type LeadSummary = typeof LeadSummary.Type;
const decodeLeads = Schema.decodeUnknownEffect(Schema.Array(LeadSummary));
const encodeProjects = Schema.encodeEffect(Schema.fromJsonString(AvalonLead.fields.workerProjects));
const encodeRoleTags = Schema.encodeEffect(Schema.fromJsonString(AvalonRoleTags));

export interface CreateLeadInput {
  readonly creator: LeadCreator;
  readonly name: typeof TrimmedNonEmptyString.Type;
  readonly domain: AvalonLeadDomain;
  readonly charter: AvalonLeadCharter;
  readonly intro?: AvalonLeadIntro | undefined;
  /** Omitted: the company default, else the org's first live lead's. */
  readonly model?: ModelSelection | undefined;
  readonly workerProjects: ReadonlyArray<ProjectId>;
}

const refuse = (reason: AvalonLeadProvisionError["reason"], message: string) =>
  new AvalonLeadProvisionError({ reason, message });

const transaction = <A, E, R>(
  sql: SqlClient.SqlClient,
  operation: string,
  effect: Effect.Effect<A, E, R>,
) =>
  sql
    .withTransaction(effect)
    .pipe(
      Effect.catchIf(SqlError.isSqlError, (cause) =>
        Effect.fail(toPersistenceSqlError(operation)(cause)),
      ),
    );

/**
 * The zero-width joiner and non-joiner spell real words in Hindi, Persian and other scripts, so a
 * name may carry them; they are dropped only when two names are compared.
 */
const JOINERS = /[\u200c\u200d]/g;
/**
 * People tell agents apart by name, so no two live ones in a company share it, in any case.
 * NFKC matches a combining accent to the precomposed one and a full-width letter to its plain
 * one; upper-then-lower folds `ς` with `σ`.
 */
const nameKey = (name: string) =>
  name.trim().normalize("NFKC").replace(JOINERS, "").toUpperCase().toLowerCase();
const namedLike = (leads: ReadonlyArray<LeadSummary>, name: string, except?: AvalonAgentId) =>
  leads.find(
    (lead) =>
      lead.agentId !== except && lead.retiredAt === null && nameKey(lead.name) === nameKey(name),
  );
const nameTaken = (name: string) => refuse("conflict", `Another agent is already called ${name}.`);
/**
 * One line of visible text, as names show everywhere and quote into prompts: no line breaks,
 * control or invisible format marks (a zero-width space, a direction override).
 */
const unsafeName = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/u;
const nameUnsafe = () => refuse("conflict", "An agent's name is one line of plain text.");

const leadsChanged = Effect.fn("AvalonLeadProvision.leadsChanged")(function* (orgId: AvalonOrgId) {
  yield* (yield* AvalonRefreshObserver).touch(orgId, "leads");
});

export const leadsIn = Effect.fn("AvalonLeadProvision.leadsIn")(function* (
  orgId: AvalonOrgId,
  options: { readonly liveOnly: boolean; readonly agentId?: AvalonAgentId },
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT l.org_id AS "orgId", l.agent_id AS "agentId", l.name, l.domain,
      l.charter, l.public_intro AS intro, l.role_tags_json AS "roleTags", l.level, a.owner_person_id AS "ownerPersonId",
      l.created_by_person_id AS "createdByPersonId", l.owner_chat_id AS "ownerChatId",
      l.models_json AS model, l.worker_projects_json AS "workerProjects", a.retired_at AS "retiredAt",
      a.retired_by_person_id AS "retiredByPersonId", a.paused_at AS "pausedAt"
    FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND a.role = 'lead'
      ${options.liveOnly ? sql`AND a.retired_at IS NULL` : sql``}
      ${options.agentId === undefined ? sql`` : sql`AND l.agent_id = ${options.agentId}`}
    ORDER BY a.created_at, l.agent_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.leadsIn")),
  );
  return yield* decodeLeads(rows).pipe(
    Effect.mapError(toPersistenceDecodeError("AvalonLeadProvision.leadsIn")),
  );
});

/** The deduplicated projects, refused unless each is a live project on this host. */
const knownProjects = Effect.fn("AvalonLeadProvision.knownProjects")(function* (
  workerProjects: ReadonlyArray<ProjectId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const projects = [...new Set(workerProjects)];
  if (projects.length === 0) return projects;
  const found = yield* sql<{ projectId: string }>`SELECT project_id AS "projectId"
      FROM projection_projects
      WHERE project_id IN ${sql.in(projects)} AND deleted_at IS NULL ORDER BY project_id`;
  const missing = projects.filter((id) => !found.some((row) => row.projectId === id));
  if (missing.length > 0)
    return yield* refuse("unknown_project", `Unknown project: ${missing.join(", ")}.`);
  return projects;
});

/** The creator, by the same mapping a paired client gets from AvalonIdentity. */
const creatorFor = Effect.fn("AvalonLeadProvision.creatorFor")(function* (creator: LeadCreator) {
  const identity = yield* AvalonIdentity;
  if (creator._tag === "session") {
    const [person] = yield* identity.resolve(creator.session);
    if (person === undefined)
      return yield* refuse("not_owner", "Please sign in again as an owner to manage agents.");
    return person;
  }
  return { _tag: "person", orgId: identity.owner.orgId, personId: creator.personId } as const;
});

/** A delegated creator makes a company agent. Its owner stays the company's owner. */
const mayCreate = Effect.fn("AvalonLeadProvision.mayCreate")(function* (person: PersonIdentity) {
  const { owner } = yield* AvalonIdentity;
  if (
    person.orgId === owner.orgId &&
    (yield* holds(person.orgId, person.personId, "agents").pipe(Effect.orElseSucceed(() => false)))
  )
    return;
  return yield* refuse(
    "not_owner",
    `Person ${person.personId} doesn't hold Agents in Avalon Flow org ${owner.orgId}.`,
  );
});

/** The model a lead gets when none is named: the company default, else the first live lead's. */
const defaultModel = Effect.fn("AvalonLeadProvision.defaultModel")(function* (orgId: AvalonOrgId) {
  const chosen = yield* companyDefaultModel(orgId).pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.defaultModel")),
  );
  if (chosen !== null) return chosen;
  const [first] = yield* leadsIn(orgId, { liveOnly: true });
  if (first === undefined)
    return yield* refuse(
      "no_models",
      "Choose a model for this agent. If none is offered, sign in to an AI account in Settings → Team & agents → AI accounts.",
    );
  return first.model;
});

export const create = Effect.fn("AvalonLeadProvision.create")(function* (input: CreateLeadInput) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const chats = yield* ChatService.AvalonChatService;
  const person: PersonIdentity = yield* creatorFor(input.creator);
  yield* mayCreate(person);
  const { owner } = yield* AvalonIdentity;
  const { orgId } = person;
  const model = input.model ?? (yield* defaultModel(orgId));
  yield* checkModel(model);
  return yield* transaction(
    sql,
    "AvalonLeadProvision.create",
    Effect.gen(function* () {
      // A re-run reports the creator's live lead of that name and domain. Writable transactions
      // open with BEGIN IMMEDIATE, so this read-then-insert can't race another create.
      const live = yield* leadsIn(orgId, { liveOnly: true });
      const same = live.find(
        (lead) =>
          lead.ownerPersonId === owner.personId &&
          lead.name === input.name &&
          lead.domain === input.domain,
      );
      if (same !== undefined) return { _tag: "existing" as const, lead: same };
      if (unsafeName.test(input.name)) return yield* nameUnsafe();
      const taken = namedLike(live, input.name);
      if (taken !== undefined) return yield* nameTaken(taken.name);
      const projects = yield* knownProjects(input.workerProjects);
      const agentId = AvalonAgentId.make(`lead-${SecureRandom.uuidV4Unsafe()}`);
      const now = yield* DateTime.now;
      yield* repo.insertAgent({
        orgId,
        agentId,
        displayName: input.name,
        role: "lead",
        ownerPersonId: owner.personId,
        createdAt: DateTime.formatIso(now),
      });
      const chat = yield* chats.createDirect(owner, { orgId, agentId });
      for (const personId of yield* holders(orgId, "agents"))
        if (!isOwnerHimself(owner, personId))
          yield* chats.createDirect({ _tag: "person", orgId, personId }, { orgId, agentId });
      // Both were decoded by the caller, so re-encoding them can't fail.
      const modelsJson = encodeLeadModel(model);
      const workerProjects = yield* encodeProjects(projects).pipe(Effect.orDie);
      const inserted = yield* AvalonLevels.insertLeadAtL0({
        orgId,
        agentId,
        name: input.name,
        since: DateTime.toEpochMillis(now),
        modelsJson,
        workerProjectsJson: workerProjects,
        ownerChatId: chat.chatId,
        domain: input.domain,
        charter: input.charter,
        createdByPersonId: person.personId,
      });
      if (!inserted) return yield* refuse("conflict", `Agent ${agentId} could not be recorded.`);
      const intro = input.intro?.trim() ?? "";
      if (intro !== "")
        yield* sql`UPDATE avalon_leads SET public_intro = ${intro}
          WHERE org_id = ${orgId} AND agent_id = ${agentId}`.pipe(
          Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.create")),
        );
      const [lead] = yield* leadsIn(orgId, { liveOnly: true, agentId });
      if (lead === undefined)
        return yield* refuse("conflict", `Agent ${agentId} could not be recorded.`);
      if (
        live.length === 0 &&
        avalonCharacterSeat(input.domain) === CHIEF_OF_STAFF_DOMAIN &&
        (yield* LeadAccess.teamAgent(orgId).pipe(
          Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.create")),
        )) === null
      ) {
        yield* switchTeamAgent(orgId, person.personId, lead);
      } else {
        yield* leadsChanged(orgId);
      }
      return { _tag: "created" as const, lead };
    }),
  ).pipe(Effect.tap(() => checkLeadNoticeNow(orgId)));
});

export const list = Effect.fn("AvalonLeadProvision.list")(function* () {
  const identity = yield* AvalonIdentity;
  return yield* leadsIn(identity.owner.orgId, { liveOnly: false });
});

interface LeadChange {
  readonly name?: typeof TrimmedNonEmptyString.Type | undefined;
  readonly domain?: AvalonLeadDomain | undefined;
  readonly charter?: AvalonLeadCharter | undefined;
  /** What teammates see about it. The prompt doesn't read it yet. */
  readonly intro?: AvalonLeadIntro | undefined;
  readonly roleTags?: AvalonRoleTags | undefined;
  /** Checked by the caller: Claude, and offered on this host. */
  readonly model?: ModelSelection | undefined;
}

/**
 * Changes a live lead's name, domain, charter or intro inside the caller's transaction. With `ownedBy`,
 * a lead that person doesn't own reads as not found. The prompt reads all three per wake-up.
 */
const change = Effect.fn("AvalonLeadProvision.change")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  fields: LeadChange,
  ownedBy?: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const live = yield* leadsIn(orgId, { liveOnly: false });
  const lead = live.find((entry) => entry.agentId === agentId);
  if (lead === undefined || (ownedBy !== undefined && !ownsAgent(lead, ownedBy)))
    return yield* refuse("not_found", `Org ${orgId} has no agent ${agentId}.`);
  if (lead.retiredAt !== null)
    return yield* refuse("retired", `Agent ${agentId} was retired at ${lead.retiredAt}.`);
  const next = {
    name: fields.name ?? lead.name,
    domain: fields.domain ?? lead.domain,
    charter: fields.charter ?? lead.charter,
    intro: fields.intro?.trim() ?? lead.intro,
    roleTags: fields.roleTags === undefined ? lead.roleTags : [...new Set(fields.roleTags)],
  };
  // Only a changed spelling is checked, so agents that shared a name before this rule keep their other edits.
  if (next.name !== lead.name && unsafeName.test(next.name)) return yield* nameUnsafe();
  const twin = next.name === lead.name ? undefined : namedLike(live, next.name, agentId);
  if (twin !== undefined) return yield* nameTaken(twin.name);
  const roleTags = yield* encodeRoleTags(next.roleTags).pipe(Effect.orDie);
  const changed = yield* sql`UPDATE avalon_leads SET name = ${next.name}, domain = ${next.domain},
      charter = ${next.charter}, public_intro = ${next.intro}, role_tags_json = ${roleTags}
    WHERE org_id = ${orgId} AND agent_id = ${agentId} RETURNING agent_id`;
  if (changed.length === 0)
    return yield* refuse("conflict", `Agent ${agentId} changed while updating.`);
  // The runner reads the row at each wake-up, so the next turn runs on it.
  if (fields.model !== undefined)
    yield* sql`UPDATE avalon_leads SET models_json = ${encodeLeadModel(fields.model)}
      WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  // Chats show the agent's name, so both rows carry it.
  yield* sql`UPDATE avalon_agents SET display_name = ${next.name}
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND role = 'lead' RETURNING agent_id`;
  yield* leadsChanged(orgId);
  return {
    lead: { ...lead, ...next, model: fields.model ?? lead.model },
    previousModel: lead.model,
  };
});

const providerFor = Effect.fn("AvalonLeadProvision.providerFor")(function* (
  model: ModelSelection,
  settings: ServerSettings,
) {
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  if (Option.isSome(registry))
    return (yield* registry.value.getProviders).find((one) => one.instanceId === model.instanceId);

  // The standalone CLI has no live provider registry. Read the picker catalog last saved by it.
  const config = yield* Effect.serviceOption(ServerConfig);
  const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const path = yield* Effect.serviceOption(Path.Path);
  if (Option.isNone(config) || Option.isNone(fs) || Option.isNone(path)) return undefined;
  const file = yield* resolveProviderStatusCachePath({
    cacheDir: config.value.providerStatusCacheDir,
    instanceId: model.instanceId,
  }).pipe(Effect.provideService(Path.Path, path.value));
  const provider = yield* readProviderStatusCache(file).pipe(
    Effect.provideService(FileSystem.FileSystem, fs.value),
  );
  return provider?.instanceId === model.instanceId && provider.driver === driverOf(settings, model)
    ? provider
    : undefined;
});

const checkModel = Effect.fn("AvalonLeadProvision.checkModel")(function* (model: ModelSelection) {
  const settings = yield* (yield* ServerSettingsService).getSettings;
  const problem = leadProviderProblem(settings, model, yield* isDevServer);
  if (problem !== undefined) return yield* refuse("unsupported_model", problem);
  const provider = yield* providerFor(model, settings);
  if (
    provider?.enabled === true &&
    provider.installed &&
    provider.status !== "error" &&
    provider.availability !== "unavailable" &&
    provider.models.length > 0 &&
    !shouldRetainMissingProviderModels(provider) &&
    findProviderModel(provider.models, model.model) === undefined
  )
    return yield* refuse(
      "unsupported_model",
      `Model "${model.model}" is not listed for provider instance "${model.instanceId}". Open Avalon Flow Settings and use the agent model picker to see its models.`,
    );
  return { settings, provider };
});

/** Replaces a live lead's domain or charter, from the host's CLI. */
export const setCharter = Effect.fn("AvalonLeadProvision.setCharter")(function* (
  agentId: AvalonAgentId,
  fields: Pick<LeadChange, "domain" | "charter">,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = (yield* AvalonIdentity).owner;
  const { lead } = yield* transaction(
    sql,
    "AvalonLeadProvision.setCharter",
    change(orgId, agentId, fields),
  );
  return { _tag: "updated" as const, lead };
});

type Tracked = Effect.Success<ReturnType<typeof tracked>>[number];

/**
 * Which reminders and schedules `personId` may see in a lead's list: only ones in a chat they are
 * in now, whose card is at or after where they joined.
 */
const readableBy = Effect.fn("AvalonLeadProvision.readableBy")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ chatId: string; from: number | null }>`SELECT chat_id AS "chatId",
      joined_seq AS "from" FROM avalon_chat_members
    WHERE org_id = ${orgId} AND principal_kind = 'person' AND person_id = ${personId}
      AND left_at IS NULL
    ORDER BY chat_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.readableBy")),
  );
  const from = new Map(rows.map((row) => [row.chatId, row.from ?? 0]));
  return (item: Tracked) => {
    const joined = item.chatId === null ? undefined : from.get(item.chatId);
    return joined !== undefined && (item.anchorSeq === null || item.anchorSeq >= joined);
  };
});

/** What waits on agents in the company's Spaces, as `personId` may know it, soonest first. */
export const waitingFor = Effect.fn("AvalonLeadProvision.waitingFor")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  agentId?: AvalonAgentId,
) {
  const zone = yield* ownerZone(orgId);
  const found = yield* readSpaceWaits({
    orgId,
    who: yield* whoFor(orgId, personId),
    moment: timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16),
    ...(agentId === undefined ? {} : { on: agentId }),
  });
  return found
    .toSorted((a, b) =>
      a.by === b.by ? 0 : b.by === null || (a.by !== null && a.by < b.by) ? -1 : 1,
    )
    .flatMap((item) => {
      const due = item.by === null ? undefined : fieldDateAt(item.by, zone);
      return item.holders.map((holder) => ({
        agentId: holder,
        row: {
          kind: "work",
          title: capText(item.title, 280),
          ...(due === undefined
            ? {}
            : { dueAt: DateTime.formatIso(DateTime.makeUnsafe(due.at)), dueAllDay: due.allDay }),
          chatId: null,
          record: { space: item.space, id: item.id },
        } satisfies AvalonLeadTracking,
      }));
    });
});

const profileOf = (
  lead: LeadSummary,
  working: ReadonlySet<string>,
  items: ReadonlyArray<Tracked>,
  sees: (item: Tracked) => boolean,
  waits: Effect.Success<ReturnType<typeof waitingFor>>,
): AvalonLeadProfile => ({
  orgId: lead.orgId,
  agentId: lead.agentId,
  name: lead.name as AvalonLeadProfile["name"],
  domain: lead.domain,
  charter: lead.charter,
  intro: lead.intro,
  roleTags: lead.roleTags,
  model: lead.model.model,
  ownerChatId: lead.ownerChatId,
  working: working.has(lead.agentId),
  tracking: [
    ...waits.filter((item) => item.agentId === lead.agentId).map((item) => item.row),
    ...items
      .filter((item) => item.agentId === lead.agentId && item.title.trim() !== "" && sees(item))
      .map((item): AvalonLeadTracking => ({
        kind: item.kind,
        title: capText(item.title, 280),
        ...(item.dueAt === null
          ? {}
          : { dueAt: DateTime.formatIso(DateTime.makeUnsafe(item.dueAt)) }),
        chatId: item.chatId,
      })),
  ].slice(0, AVALON_LEAD_TRACKING_CAP),
  ...(lead.pausedAt === null
    ? {}
    : { paused: { at: DateTime.formatIso(DateTime.makeUnsafe(lead.pausedAt)) } }),
  ...(lead.retiredAt === null
    ? {}
    : {
        retired: {
          at: DateTime.formatIso(DateTime.makeUnsafe(lead.retiredAt)),
          byPersonId: lead.retiredByPersonId,
        },
      }),
});

/** Managers see company agents, including retired ones on request, in their own chats. */
export const profiles = Effect.fn("AvalonLeadProvision.profiles")(function* (
  person: PersonIdentity,
  options: { readonly includeRetired?: boolean | undefined } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const { owner } = yield* AvalonIdentity;
  // Show each manager their own chat with the agent.
  const manager =
    person.orgId === owner.orgId &&
    !isOwnerHimself(owner, person.personId) &&
    (yield* holds(person.orgId, person.personId, "agents").pipe(Effect.orElseSucceed(() => false)));
  const includeRetired =
    options.includeRetired === true &&
    person.orgId === owner.orgId &&
    (isOwnerHimself(owner, person.personId) || manager);
  const chatsOf = manager
    ? new Map(
        (yield* sql<{ agentId: string; chatId: AvalonChatId }>`SELECT l.agent_id AS "agentId",
            c.chat_id AS "chatId" FROM avalon_leads l
          JOIN avalon_chats c ON c.org_id = l.org_id AND c.kind = 'direct'
            AND c.direct_key = ${person.personId} || ':' || l.agent_id
          WHERE l.org_id = ${person.orgId} ORDER BY l.agent_id`.pipe(
          Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.profiles")),
        )).map((row) => [row.agentId, row.chatId]),
      )
    : undefined;
  const own = (yield* leadsIn(person.orgId, { liveOnly: !includeRetired })).flatMap((lead) => {
    if (ownsAgent(lead, person.personId)) return [lead];
    if (chatsOf === undefined) return [];
    const chatId = chatsOf.get(lead.agentId);
    return ownsAgent(lead, owner.personId) && chatId !== undefined
      ? [{ ...lead, ownerChatId: chatId }]
      : [];
  });
  const leads = [
    ...own.filter((lead) => lead.retiredAt === null),
    ...own.filter((lead) => lead.retiredAt !== null),
  ];
  if (leads.length === 0) return [];
  const running = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_wakeups
    WHERE org_id = ${person.orgId} AND status = 'running' ORDER BY agent_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.profiles")),
  );
  const working = new Set(running.map((row) => row.agentId));
  const items = yield* tracked(person.orgId);
  const sees = yield* readableBy(person.orgId, person.personId);
  const waits = yield* waitingFor(person.orgId, person.personId);
  return leads.map((lead) => profileOf(lead, working, items, sees, waits));
});

/**
 * The owner changes what one of their leads is called and what it is for. Owner only, like
 * `create`; another person's lead, or another org's, reads as not found.
 */
export const update = Effect.fn("AvalonLeadProvision.update")(function* (input: {
  readonly editor: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly fields: LeadChange;
}) {
  const sql = yield* SqlClient.SqlClient;
  const person: PersonIdentity = yield* creatorFor(input.editor);
  yield* mayCreate(person);
  if (person.orgId !== input.orgId)
    return yield* refuse("not_found", `Org ${input.orgId} has no agent ${input.agentId}.`);
  const checked =
    input.fields.model === undefined ? undefined : yield* checkModel(input.fields.model);
  const recovery = yield* Effect.serviceOption(Memory.MemoryRecoveryHooks);
  return yield* transaction(
    sql,
    "AvalonLeadProvision.update",
    Effect.gen(function* () {
      const { owner } = yield* AvalonIdentity;
      const { lead, previousModel } = yield* change(
        person.orgId,
        input.agentId,
        input.fields,
        owner.personId,
      );
      if (checked !== undefined && Option.isSome(recovery)) {
        const line = modelChangeNotice(
          checked.settings,
          previousModel,
          lead.model,
          lead.name,
          modelLabel(checked.provider === undefined ? null : [checked.provider], lead.model),
        );
        if (line !== undefined) {
          const dreamLead = yield* liveLead(sql, lead.orgId, {
            prefer: CHIEF_OF_STAFF_DOMAIN,
          }).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Avalon could not select the nightly memory update's agent", {
                cause,
              }).pipe(Effect.as(undefined)),
            ),
          );
          if (dreamLead?.agentId === lead.agentId)
            yield* sql.afterCommit(
              Effect.suspend(() =>
                recovery.value.notify({
                  orgId: lead.orgId,
                  branch: "none",
                  reason: "Nightly memory update model changed",
                  owner: line,
                }),
              ),
            );
        }
      }
      return yield* profileIn(lead, person.personId);
    }),
  );
});

/** One lead's profile as `reader` may see it, in the caller's transaction. */
export const profileIn = Effect.fn("AvalonLeadProvision.profileIn")(function* (
  lead: LeadSummary,
  reader: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const running = yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${lead.orgId}
    AND agent_id = ${lead.agentId} AND status = 'running' ORDER BY wakeup_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.profileIn")),
  );
  const chatId = ownsAgent(lead, reader)
    ? undefined
    : yield* directChatWith(sql, lead.orgId, reader, lead.agentId).pipe(
        Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.profileIn")),
      );
  return profileOf(
    chatId === undefined ? lead : { ...lead, ownerChatId: chatId },
    new Set(running.length > 0 ? [lead.agentId] : []),
    yield* tracked(lead.orgId),
    yield* readableBy(lead.orgId, reader),
    yield* waitingFor(lead.orgId, reader, lead.agentId),
  );
});

/** Checks management access inside the transaction. The host command acts as the owner. */
export const retirable = Effect.fn("AvalonLeadProvision.retirable")(function* (input: {
  readonly by: LeadActor;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}) {
  const { owner } = yield* AvalonIdentity;
  const missing = refuse("not_found", `Org ${input.orgId} has no agent ${input.agentId}.`);
  const person: PersonIdentity | undefined =
    input.by._tag === "host" ? undefined : yield* creatorFor(input.by);
  const orgId = person?.orgId ?? owner.orgId;
  if (orgId !== input.orgId) return yield* missing;
  const [lead] = yield* leadsIn(orgId, { liveOnly: false, agentId: input.agentId });
  if (lead === undefined) return yield* missing;
  if (
    person !== undefined &&
    !(yield* holds(orgId, person.personId, "agents").pipe(Effect.orElseSucceed(() => false)))
  ) {
    if (!ownsAgent(lead, person.personId)) return yield* missing;
    yield* mayCreate(person);
  }
  return { lead, by: person?.personId ?? null };
});

/**
 * Retires a lead. It is not deleted: its chats, history, memory and Work stay, and `restore`
 * brings it back. In one transaction: no turn of it runs again, what it has in flight stops or
 * waits (`Retirement.retire`), and after commit its running turns are stopped. The owner keeps a
 * live lead of their own, and teammates the team agent's successor, so someone always answers.
 */
export const retire = Effect.fn("AvalonLeadProvision.retire")(function* (input: {
  readonly by: LeadActor;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  /** Required when it is the team agent: who teammates talk to instead. */
  readonly nextTeamAgentId?: AvalonAgentId | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* ChatService.AvalonChatService;
  const stop = yield* Effect.serviceOption(AvalonStop);
  const queue = yield* Effect.serviceOption(AvalonEventQueue);
  const care = yield* Effect.serviceOption(AvalonHostCare);
  const presence = yield* Effect.serviceOption(AvalonPresence);
  return yield* transaction(
    sql,
    "AvalonLeadProvision.retire",
    Effect.gen(function* () {
      const { lead, by } = yield* retirable(input);
      if (lead.retiredAt !== null)
        return {
          _tag: "already_retired" as const,
          lead,
          profile: yield* profileIn(lead, by ?? lead.ownerPersonId),
        };
      const { owner } = yield* AvalonIdentity;
      const others = (yield* leadsIn(lead.orgId, { liveOnly: true })).filter(
        (entry) => entry.agentId !== lead.agentId && entry.ownerPersonId === owner.personId,
      );
      if (lead.ownerPersonId === owner.personId && others.length === 0)
        return yield* refuse(
          "last_agent",
          `${lead.name} is your only agent. Create another before retiring it.`,
        );
      const team = yield* LeadAccess.teamAgent(lead.orgId).pipe(
        Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.retire")),
      );
      if (team === lead.agentId) {
        const live = yield* leadsIn(lead.orgId, { liveOnly: true });
        if (input.nextTeamAgentId === undefined)
          return yield* refuse(
            "conflict",
            `${lead.name} is the team agent, so teammates talk to it. Choose who they should talk to instead, then retire it.`,
          );
        const next = live.find(
          (entry) => entry.agentId === input.nextTeamAgentId && entry.agentId !== lead.agentId,
        );
        if (next === undefined)
          return yield* refuse(
            "not_found",
            `The team needs an active agent other than ${lead.name} to talk to instead.`,
          );
        yield* switchTeamAgent(lead.orgId, by ?? owner.personId, next);
      }
      const now = yield* DateTime.now;
      const retiredAt = DateTime.formatIso(now);
      const changed = yield* sql`UPDATE avalon_agents
          SET retired_at = ${retiredAt}, retired_by_person_id = ${by}
          WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId} AND role = 'lead'
            AND retired_at IS NULL
          RETURNING agent_id`;
      if (changed.length === 0)
        return yield* refuse("conflict", `Agent ${lead.agentId} changed while retiring.`);
      yield* leadsChanged(lead.orgId);
      yield* chats.mootAsks({
        orgId: lead.orgId,
        reason: { kind: "agent_retired", agentId: lead.agentId },
      });
      const stopped = yield* Retirement.retire(
        { orgId: lead.orgId, agentId: lead.agentId, retiredAt, now: DateTime.toEpochMillis(now) },
        chats,
      );
      const after = Effect.gen(function* () {
        if (Option.isSome(stop) && stopped.turns.length > 0)
          yield* stop.value.abortTurns(lead.orgId, stopped.turns);
        // Wakes the runner, which ends its thread.
        if (Option.isSome(queue))
          yield* queue.value
            .expireAgent(lead.orgId, lead.agentId)
            .pipe(
              Effect.catchCause((cause) => Effect.logWarning("Avalon retire wake failed", cause)),
            );
        if (Option.isSome(care)) yield* care.value.refresh(lead.orgId);
        if (Option.isSome(presence))
          yield* syncQueued(presence.value, lead.orgId, lead.agentId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.catchCause((cause) => Effect.logWarning("Avalon retire line failed", cause)),
          );
      });
      yield* sql.afterCommit(after);
      const retired = { ...lead, retiredAt, retiredByPersonId: by };
      return {
        _tag: "retired" as const,
        lead: retired,
        profile: yield* profileIn(retired, by ?? lead.ownerPersonId),
      };
    }),
  ).pipe(Effect.tap(() => checkLeadNoticeNow(input.orgId)));
});

/**
 * Brings a retired lead back as it was: its chats, level, access and Work, and the timers and
 * schedules retiring paused. Its next turn starts a fresh thread. Events that expired stay
 * expired. Refused while another live lead has its name.
 */
export const restore = Effect.fn("AvalonLeadProvision.restore")(function* (input: {
  readonly by: LeadActor;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* transaction(
    sql,
    "AvalonLeadProvision.restore",
    Effect.gen(function* () {
      const { lead, by } = yield* retirable(input);
      if (lead.retiredAt === null)
        return {
          _tag: "already_live" as const,
          lead,
          profile: yield* profileIn(lead, by ?? lead.ownerPersonId),
        };
      const twin = namedLike(yield* leadsIn(lead.orgId, { liveOnly: true }), lead.name);
      if (twin !== undefined) return yield* nameTaken(twin.name);
      const changed = yield* sql`UPDATE avalon_agents
          SET retired_at = NULL, retired_by_person_id = NULL
          WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId} AND role = 'lead'
            AND retired_at IS NOT NULL
          RETURNING agent_id`;
      if (changed.length === 0)
        return yield* refuse("conflict", `Agent ${lead.agentId} changed while restoring.`);
      yield* leadsChanged(lead.orgId);
      yield* Retirement.restore({
        orgId: lead.orgId,
        agentId: lead.agentId,
        retiredAt: lead.retiredAt,
        now: DateTime.toEpochMillis(yield* DateTime.now),
      });
      const restored = { ...lead, retiredAt: null, retiredByPersonId: null };
      return {
        _tag: "restored" as const,
        lead: restored,
        profile: yield* profileIn(restored, by ?? lead.ownerPersonId),
      };
    }),
  ).pipe(Effect.tap(() => checkLeadNoticeNow(input.orgId)));
});

/** The host's `avalon lead retire` and `restore`: the same methods, acting as the host's owner. */
export const retireOnHost = Effect.fn("AvalonLeadProvision.retireOnHost")(function* (
  agentId: AvalonAgentId,
) {
  const { owner } = yield* AvalonIdentity;
  return yield* retire({ by: { _tag: "host" }, orgId: owner.orgId, agentId });
});
export const restoreOnHost = Effect.fn("AvalonLeadProvision.restoreOnHost")(function* (
  agentId: AvalonAgentId,
) {
  const { owner } = yield* AvalonIdentity;
  return yield* restore({ by: { _tag: "host" }, orgId: owner.orgId, agentId });
});

/**
 * Pauses or resumes one live agent. Paused, nothing new wakes it: what reaches it waits in its
 * queue, and a reply already under way still lands. Resuming lets the runner take what waited.
 */
export const setPaused = Effect.fn("AvalonLeadProvision.setPaused")(function* (input: {
  readonly by: LeadActor;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly paused: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* Effect.serviceOption(AvalonEventQueue);
  const presence = yield* Effect.serviceOption(AvalonPresence);
  return yield* transaction(
    sql,
    "AvalonLeadProvision.setPaused",
    Effect.gen(function* () {
      const { lead, by } = yield* retirable(input);
      if (lead.retiredAt !== null)
        return yield* refuse("retired", `Agent ${lead.agentId} was retired at ${lead.retiredAt}.`);
      if ((lead.pausedAt !== null) === input.paused)
        return yield* profileIn(lead, by ?? lead.ownerPersonId);
      const pausedAt = input.paused ? DateTime.formatIso(yield* DateTime.now) : null;
      yield* sql`UPDATE avalon_agents SET paused_at = ${pausedAt}
        WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.setPaused")),
      );
      yield* leadsChanged(lead.orgId);
      if (!input.paused && Option.isSome(queue))
        yield* sql.afterCommit(queue.value.nudge(lead.orgId));
      // A message already waiting reads as paused, and after Resume as about to be answered, even
      // when nothing can claim it at once (Stop all).
      if (Option.isSome(presence))
        yield* sql.afterCommit(
          syncQueued(presence.value, lead.orgId, lead.agentId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        );
      return yield* profileIn({ ...lead, pausedAt }, by ?? lead.ownerPersonId);
    }),
  ).pipe(Effect.tap(() => checkLeadNoticeNow(input.orgId)));
});

/** The model new agents start on, for owner-level people; null until one is chosen. */
export const agentDefaults = Effect.fn("AvalonLeadProvision.agentDefaults")(function* (
  editor: LeadCreator,
  orgId: AvalonOrgId,
) {
  const person: PersonIdentity = yield* creatorFor(editor);
  yield* mayCreate(person);
  if (person.orgId !== orgId) return yield* refuse("not_found", `No org ${orgId}.`);
  const model = yield* companyDefaultModel(orgId).pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.agentDefaults")),
  );
  if (model !== null) return { orgId, model, chosen: true };
  const [first] = yield* leadsIn(orgId, { liveOnly: true });
  return { orgId, model: first?.model ?? null, chosen: false };
});

export const setAgentDefaults = Effect.fn("AvalonLeadProvision.setAgentDefaults")(function* (
  editor: LeadCreator,
  orgId: AvalonOrgId,
  model: ModelSelection,
) {
  const sql = yield* SqlClient.SqlClient;
  const person: PersonIdentity = yield* creatorFor(editor);
  yield* mayCreate(person);
  if (person.orgId !== orgId) return yield* refuse("not_found", `No org ${orgId}.`);
  yield* checkModel(model);
  const json = encodeLeadModel(model);
  yield* sql`INSERT INTO avalon_agent_defaults (org_id, models_json) VALUES (${orgId}, ${json})
    ON CONFLICT (org_id) DO UPDATE SET models_json = excluded.models_json`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.setAgentDefaults")),
  );
  yield* leadsChanged(orgId);
  return { orgId, model, chosen: true };
});

/** The caller when owner-level or handed `people`, and the live lead being shared. */
const ownedLead = Effect.fn("AvalonLeadProvision.ownedLead")(function* (input: {
  readonly editor: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}) {
  const person = yield* creatorFor(input.editor);
  if (
    !(yield* holds(person.orgId, person.personId, "people").pipe(Effect.orElseSucceed(() => false)))
  )
    return yield* refuse("not_owner", "Only an owner can change who may message this agent.");
  const missing = refuse("not_found", `Org ${input.orgId} has no agent ${input.agentId}.`);
  if (person.orgId !== input.orgId) return yield* missing;
  const [lead] = yield* leadsIn(person.orgId, { liveOnly: true, agentId: input.agentId });
  const { owner } = yield* AvalonIdentity;
  if (lead === undefined || lead.ownerPersonId !== owner.personId) return yield* missing;
  return { person, lead };
});

/**
 * Everyone who may message the agent now, since they were added or last let back; owners and
 * co-owners marked, as they are never restricted. `everyone` (the team agent, as older phones
 * read it) only while no one is restricted from it, so those phones list who can and may lift.
 */
const accessRows = Effect.fn("AvalonLeadProvision.accessRows")(function* (lead: LeadSummary) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    personId: AvalonPersonId;
    displayName: string;
    createdAt: string;
    lifted: number | null;
    ownerLevel: number;
    restricted: number;
  }>`
    SELECT p.person_id AS "personId", p.display_name AS "displayName", p.created_at AS "createdAt",
      (SELECT MAX(rl.lifted_at) FROM avalon_reach_limits rl WHERE rl.org_id = p.org_id
        AND rl.one_kind = 'agent' AND rl.one_id = ag.agent_id AND rl.other_kind = 'person'
        AND rl.other_id = p.person_id) AS lifted,
      (${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
        OR p.person_id = ag.owner_person_id) AS "ownerLevel",
      ${sql.literal(Reach.restrictedSql("p.org_id", "ag.agent_id", "p.person_id"))} AS restricted
    FROM avalon_people p
    JOIN avalon_agents ag ON ag.org_id = p.org_id AND ag.agent_id = ${lead.agentId}
    WHERE p.org_id = ${lead.orgId} AND p.removed_at IS NULL
    ORDER BY p.created_at, p.person_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.accessRows")),
  );
  const team = yield* LeadAccess.teamAgent(lead.orgId).pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.accessRows")),
  );
  return {
    everyone: team === lead.agentId && rows.every((row) => row.restricted === 0),
    people: rows
      .filter((row) => row.restricted === 0)
      .map((row) => ({
        personId: row.personId,
        displayName: row.displayName as AvalonLeadAccessResult["people"][number]["displayName"],
        since:
          row.lifted === null ? row.createdAt : DateTime.formatIso(DateTime.makeUnsafe(row.lifted)),
        ownerLevel: row.ownerLevel === 1,
      })),
  } satisfies AvalonLeadAccessResult;
});

/** Who besides the owner may message one of the owner's leads. Owner only, like `update`. */
export const access = Effect.fn("AvalonLeadProvision.access")(function* (
  input: Parameters<typeof ownedLead>[0],
) {
  const { lead } = yield* ownedLead(input);
  return yield* accessRows(lead);
});

/** A refused restriction or lift, as the agent page's error: owners and co-owners conflict. */
const limitRefused = (change: Reach.LimitChange) =>
  change._tag === "refused"
    ? refuse(change.reason === "not_found" ? "not_found" : "conflict", change.message)
    : Effect.void;

/**
 * The owner lifts a restriction on a person and one of their leads (`Reach`). That person has
 * their own direct chat with it, which the owner is not in; letting them back reopens it.
 */
export const allow = Effect.fn("AvalonLeadProvision.allow")(function* (
  input: Parameters<typeof ownedLead>[0] & { readonly personId: AvalonPersonId },
) {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* ChatService.AvalonChatService;
  return yield* transaction(
    sql,
    "AvalonLeadProvision.allow",
    Effect.gen(function* () {
      const { person, lead } = yield* ownedLead(input);
      // The owner already talks to it; everyone else must be a person of this org.
      const known = yield* sql`SELECT 1 FROM avalon_people
        WHERE org_id = ${lead.orgId} AND person_id = ${input.personId} LIMIT 1`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.allow")),
      );
      if (known.length === 0 || ownsAgent(lead, input.personId))
        return yield* refuse("not_found", `Org ${lead.orgId} has no such person to allow.`);
      const change = yield* Reach.setLimit({
        orgId: lead.orgId,
        by: person.personId,
        a: Reach.person(input.personId),
        b: Reach.agent(lead.agentId),
        restricted: false,
      }).pipe(Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.allow")));
      yield* limitRefused(change);
      if (change._tag === "changed") yield* leadsChanged(lead.orgId);
      // Someone removed has the row lifted and no chat opened.
      if (yield* liveAgain(lead.orgId, Reach.person(input.personId), Reach.agent(lead.agentId)))
        yield* chats.createDirect(
          { _tag: "person", orgId: lead.orgId, personId: input.personId },
          { orgId: lead.orgId, agentId: lead.agentId },
        );
      return yield* accessRows(lead);
    }),
  );
});

/**
 * The owner restricts a person and one of their leads, both ways (`Reach`). Nothing they send
 * wakes it from here on and what was still waiting is dropped; a reply already under way still
 * lands. Their chat stays theirs to read but not to write in, and one they never wrote in leaves
 * their list. Owners and co-owners are never restricted.
 */
export const disallow = Effect.fn("AvalonLeadProvision.disallow")(function* (
  input: Parameters<typeof ownedLead>[0] & { readonly personId: AvalonPersonId },
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* transaction(
    sql,
    "AvalonLeadProvision.disallow",
    Effect.gen(function* () {
      const { person, lead } = yield* ownedLead(input);
      const change = yield* Reach.setLimit({
        orgId: lead.orgId,
        by: person.personId,
        a: Reach.person(input.personId),
        b: Reach.agent(lead.agentId),
        restricted: true,
      }).pipe(Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.disallow")));
      yield* limitRefused(change);
      if (change._tag !== "changed") return yield* accessRows(lead);
      yield* leadsChanged(lead.orgId);
      yield* closeDirect(yield* closeDeps, lead, input.personId, null);
      return yield* accessRows(lead);
    }),
  );
});

/** Both sides of a lifted pair are live and may message each other again. */
const liveAgain = (orgId: AvalonOrgId, a: Reach.AvalonParty, b: Reach.AvalonParty) =>
  Reach.reaches(orgId, a, b).pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.lift")),
  );

const toReach = (party: AvalonReachParty): Reach.AvalonParty =>
  party.kind === "person" ? Reach.person(party.personId) : Reach.agent(party.agentId);
const fromReach = (kind: "agent" | "person", id: string): AvalonReachParty =>
  kind === "person"
    ? { kind, personId: AvalonPersonId.make(id) }
    : { kind, agentId: AvalonAgentId.make(id) };

/** The restrictions that bind now: one stored before someone became a co-owner binds no one. */
const reachRows = Effect.fn("AvalonLeadProvision.reachRows")(
  function* (orgId: AvalonOrgId) {
    const sql = yield* SqlClient.SqlClient;
    const limits: Array<AvalonReachListResult["limits"][number]> = [];
    for (const row of yield* Reach.liveLimits(orgId)) {
      const one = fromReach(row.oneKind, row.oneId);
      const other = fromReach(row.otherKind, row.otherId);
      if ((yield* Reach.mayReach(orgId, toReach(one), toReach(other))) !== "restricted") continue;
      const memberOf = (kind: "agent" | "person", id: string) =>
        sql`EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id
          AND m.chat_id = c.chat_id AND m.left_at IS NULL AND m.principal_kind = ${kind}
          AND (CASE m.principal_kind WHEN 'agent' THEN m.agent_id ELSE m.person_id END) = ${id})`;
      // Untitled rooms have no name to show.
      const groups = yield* sql<{ title: string }>`SELECT c.title FROM avalon_chats c
        WHERE c.org_id = ${orgId} AND c.kind IN ('team_group', 'project_group')
          AND c.archived_at IS NULL AND c.title IS NOT NULL
          AND ${memberOf(row.oneKind, row.oneId)} AND ${memberOf(row.otherKind, row.otherId)}
        ORDER BY c.title, c.chat_id`;
      limits.push({
        one,
        other,
        setBy: row.setBy,
        setAt: DateTime.formatIso(DateTime.makeUnsafe(row.setAt)),
        groups: groups.map((group) => group.title),
      });
    }
    const restrictable = yield* sql<{ personId: AvalonPersonId }>`
      SELECT p.person_id AS "personId" FROM avalon_people p
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
        AND NOT ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
      ORDER BY p.created_at, p.person_id`;
    return {
      limits,
      restrictable: restrictable.map((row) => row.personId),
    } satisfies AvalonReachListResult;
  },
  Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.reachRows")),
);

/** The caller, when owner-level or handed `people` in this org. */
const reachEditor = Effect.fn("AvalonLeadProvision.reachEditor")(function* (
  editor: LeadCreator,
  orgId: AvalonOrgId,
) {
  const person = yield* creatorFor(editor);
  if (
    person.orgId !== orgId ||
    !(yield* holds(person.orgId, person.personId, "people").pipe(Effect.orElseSucceed(() => false)))
  )
    return yield* refuse("not_owner", "Only the owner or a co-owner restricts who messages whom.");
  return person;
});

/** Who may not message whom: Settings' list. Owners and co-owners only. */
export const reachList = Effect.fn("AvalonLeadProvision.reachList")(function* (input: {
  readonly editor: LeadCreator;
  readonly orgId: AvalonOrgId;
}) {
  yield* reachEditor(input.editor, input.orgId);
  return yield* reachRows(input.orgId);
});

/**
 * Restricts a pair of a person and an agent or another person, both ways, or lifts it. A person
 * and an agent go as the agent page's revoke and grant do; two people's own chat turns read-only
 * for both, and back.
 */
export const reachSet = Effect.fn("AvalonLeadProvision.reachSet")(function* (input: {
  readonly editor: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly a: AvalonReachParty;
  readonly b: AvalonReachParty;
  readonly restricted: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* ChatService.AvalonChatService;
  return yield* transaction(
    sql,
    "AvalonLeadProvision.reachSet",
    Effect.gen(function* () {
      const person = yield* reachEditor(input.editor, input.orgId);
      const { orgId } = input;
      const change = yield* Reach.setLimit({
        orgId,
        by: person.personId,
        a: toReach(input.a),
        b: toReach(input.b),
        restricted: input.restricted,
      }).pipe(Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.reachSet")));
      yield* limitRefused(change);
      if (change._tag !== "changed") return yield* reachRows(orgId);
      const deps = yield* closeDeps;
      const agent = [input.a, input.b].find((one) => one.kind === "agent");
      const people = [input.a, input.b].flatMap((one) =>
        one.kind === "person" ? [one.personId] : [],
      );
      if (agent?.kind === "agent" && people[0] !== undefined) {
        const lead = { orgId, agentId: agent.agentId };
        if (input.restricted) yield* closeDirect(deps, lead, people[0], null);
        else {
          const [had] = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${orgId}
            AND kind = 'direct' AND direct_key = ${LeadAccess.directKey(people[0], agent.agentId)}
            LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.reachSet")));
          // A removed person or retired agent has the row lifted and no chat opened.
          if (
            had !== undefined &&
            (yield* liveAgain(orgId, Reach.person(people[0]), Reach.agent(agent.agentId)))
          )
            yield* chats.createDirect({ _tag: "person", orgId, personId: people[0] }, lead);
        }
      } else if (people[0] !== undefined && people[1] !== undefined)
        yield* setPeoplePair(
          deps,
          orgId,
          [people[0], people[1]],
          input.restricted ? "guest" : "member",
        ).pipe(Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.reachSet")));
      yield* leadsChanged(orgId);
      return yield* reachRows(orgId);
    }),
  );
});

/** What closing a direct chat needs, read from the caller's services. */
const closeDeps = Effect.gen(function* () {
  return {
    repo: yield* Repository.AvalonChatRepository,
    hub: yield* Hub.AvalonChatHub,
    presence: yield* Effect.serviceOption(AvalonPresence),
  };
});

/** The members with a device that still opens Avalon: who the team agent is for. */
const teammates = Effect.fn("AvalonLeadProvision.teammates")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  // Owner-level people have their own chat with every agent already.
  const rows = yield* sql<{ personId: AvalonPersonId }>`
    SELECT DISTINCT b.person_id AS "personId" FROM avalon_session_bindings b
    WHERE b.org_id = ${orgId} AND b.revoked_at IS NULL
      AND NOT ${sql.literal(ownerLevelSql("b.org_id", "b.person_id"))}
    ORDER BY b.person_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.teammates")),
  );
  return rows.map((row) => row.personId);
});

/** The agent every teammate may message, or null when the owner has none. */
export const teamAgent = (orgId: AvalonOrgId) =>
  LeadAccess.teamAgent(orgId).pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.teamAgent")),
  );

/**
 * The owner or a co-owner picks the team agent, or none. Each teammate gets a direct chat with it,
 * reopened if they had one; their chats with the previous one stay as they were.
 */
export const setTeamAgent = Effect.fn("AvalonLeadProvision.setTeamAgent")(function* (input: {
  readonly editor: LeadCreator;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* transaction(
    sql,
    "AvalonLeadProvision.setTeamAgent",
    Effect.gen(function* () {
      const person: PersonIdentity = yield* creatorFor(input.editor);
      yield* mayCreate(person);
      if (person.orgId !== input.orgId)
        return yield* refuse("not_found", `Org ${input.orgId} has no such agent.`);
      const live = yield* leadsIn(person.orgId, { liveOnly: true });
      const next =
        input.agentId === null ? null : live.find((lead) => lead.agentId === input.agentId);
      if (next === undefined)
        return yield* refuse("not_found", `Org ${input.orgId} has no agent ${input.agentId}.`);
      return { teamAgentId: yield* switchTeamAgent(person.orgId, person.personId, next) };
    }),
  );
});

/**
 * Inside the caller's transaction: `next` (or none) becomes the team agent. Each teammate gets a
 * direct chat with it, reopened if they had one.
 */
const switchTeamAgent = Effect.fn("AvalonLeadProvision.switchTeamAgent")(function* (
  orgId: AvalonOrgId,
  setBy: AvalonPersonId,
  next: LeadSummary | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* ChatService.AvalonChatService;
  const sqlError = toPersistenceSqlError("AvalonLeadProvision.setTeamAgent");
  const previous = yield* LeadAccess.teamAgent(orgId).pipe(Effect.mapError(sqlError));
  const nextId = next?.agentId ?? null;
  if (previous === nextId) return nextId;
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  yield* (
    nextId === null
      ? sql`DELETE FROM avalon_team_agents WHERE org_id = ${orgId}`
      : sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
          VALUES (${orgId}, ${nextId}, ${setBy}, ${now})
          ON CONFLICT (org_id) DO UPDATE SET agent_id = excluded.agent_id,
            set_by = excluded.set_by, set_at = excluded.set_at`
  ).pipe(Effect.mapError(sqlError));
  const people = yield* teammates(orgId);
  // Everyone keeps messaging the previous one (`Reach`); only the new one's chats are opened,
  // and none for someone restricted from it: the switch goes on all the same.
  if (next !== null)
    for (const personId of people)
      if (yield* liveAgain(orgId, Reach.person(personId), Reach.agent(next.agentId)))
        yield* chats.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId: next.agentId },
        );
  yield* leadsChanged(orgId);
  return nextId;
});

export { messageable } from "./messageable.ts";

/**
 * The leads of other people this person may message, oldest first: name, what the owner lets
 * teammates read about it, the person's own chat with it, and who owns it (and so can see that
 * chat). Nothing else of the lead.
 */
export const contacts = Effect.fn("AvalonLeadProvision.contacts")(function* (
  person: PersonIdentity,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Omit<AvalonLeadContact, "ownerName"> & { readonly ownerName: string }>`
    SELECT l.org_id AS "orgId", l.agent_id AS "agentId", l.name, l.public_intro AS intro,
      c.chat_id AS "chatId", o.display_name AS "ownerName"
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      AND a.role = 'lead' AND a.retired_at IS NULL AND a.owner_person_id <> ${person.personId}
    JOIN avalon_people o ON o.org_id = a.org_id AND o.person_id = a.owner_person_id
    JOIN avalon_chats c ON c.org_id = l.org_id AND c.kind = 'direct'
      AND c.direct_key = ${person.personId} || ':' || l.agent_id
    JOIN avalon_people me ON me.org_id = l.org_id AND me.person_id = ${person.personId}
    WHERE l.org_id = ${person.orgId}
      AND NOT ${sql.literal(Reach.restrictedSql("l.org_id", "l.agent_id", "me.person_id"))}
    ORDER BY a.created_at, l.agent_id`.pipe(
    Effect.mapError(toPersistenceSqlError("AvalonLeadProvision.contacts")),
  );
  return rows.map(({ orgId, agentId, name, intro, chatId, ownerName }) => ({
    orgId,
    agentId,
    name,
    intro,
    chatId,
    ownerName,
  }));
});

/** What the CLI provides on top of the server's SQLite and environment layers. */
export const layer = Layer.mergeAll(
  AvalonIdentity.layer.pipe(Layer.provide(AvalonIdentityConfig.layer)),
  ChatService.layer,
).pipe(
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(Repository.layer),
  Layer.provide(AvalonPersistence.layer),
);

/** Settings name each provider instance's driver; the CLI reads this host's file. */
export const settingsLayer = serverSettingsLayer;

export type Requirements =
  | Layer.Success<typeof layer>
  | SqlClient.SqlClient
  | ServerSettingsService;
