// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and constant-time invite verification.
import * as NodeCrypto from "node:crypto";
import {
  AuthAccessWriteScope,
  AuthAvalonChatScope,
  AuthStandardClientScopes,
  AVALON_DEVICE_LINK_TTL_MINUTES,
  AVALON_INVITE_DEFAULT_TTL_HOURS,
  AvalonChatError,
  AvalonInviteId,
  formatAvalonWhen,
  AvalonPerson,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  type AvalonAgentId,
  type AvalonOrgId,
  type AvalonPeopleCreateInviteInput,
  type AvalonPeopleCreateInviteResult,
  AVALON_OWNER_NAME_UNSET,
  type AvalonInviteAcceptRequest,
  type AvalonInviteLook,
  type AvalonInviteLookResult,
  type AvalonInviteAcceptResult,
  type AvalonPeopleListInvitesResult,
  type AvalonPeopleListResult,
  type AvalonPeopleRevokeInviteInput,
  type AvalonPeopleListDevicesInput,
  type AvalonPeopleListDevicesResult,
  type AvalonPeopleRevokeDeviceInput,
  type AvalonPeopleLetDeviceBackInInput,
  type AvalonPeopleLinkDeviceInput,
  type AvalonPeopleLinkDeviceResult,
  type AvalonPeopleRemoveAccessInput,
  type AvalonPeopleSetGithubLoginInput,
  type AvalonPeopleSetAccessInput,
  type AvalonPeopleSetPlacesInput,
  type AvalonScopeTransferInput,
  type AvalonScopeTransferResult,
  AvalonPersonPlaceSwitches,
  type AvalonPersonPlaces,
  type AvalonAccessMeInput,
  type AvalonAccessMeResult,
  type AvalonPeopleUpdateProfileInput,
  AvalonChatsSettleAfterHours,
  AvalonChatOpensIn,
  AvalonPersonProfile,
  AvalonPersonQuietHours,
  type AvalonPeopleSetOwnerNameInput,
  type AuthSessionId,
  AvalonRoleTags,
  avalonOwnerLevel,
  STORED_ID,
} from "@t3tools/contracts";
import { avalonShownClientLabel } from "@t3tools/shared/avalonProduct";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { tell, tellOwners, type News } from "../bell/bell.ts";
import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import {
  deviceBlockState,
  keptOutSince,
  letBackIn,
  proofKeyRevoked,
} from "../auth/ProofKeySessions.ts";
import {
  AVALON_HOST_SUBJECT,
  AVALON_MEMBER_SESSION_TTL,
  AVALON_MEMBER_SUBJECT,
} from "../auth/sessionHooks.ts";
import { sessionUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { toPersistenceSqlError, PersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { afterPersonLeft, reopenEmptied } from "../chat/groupOwner.ts";
import { publicAddress } from "../publicAddress.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { abortChatTurns } from "../lead/Audience.ts";
import { closeUngranted } from "../lead/directClose.ts";
import { signedInPeople } from "./signedIn.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import {
  finishPersonJoin,
  freezeMovedCard,
  onPersonJoined,
  onPersonRemoved,
  settleCards,
} from "../lead/ChatSharing.ts";
import { advanceSharedFloor, recordJoin } from "../chat/sharing.ts";
import { AvalonStop } from "../lead/AvalonStop.ts";
import { AvalonPresence, syncQueued } from "../reply/AvalonPresence.ts";
import { leaveForOwner } from "../lead/leaveNotice.ts";
import { loads } from "../lead/peopleRead.ts";
import { placeRefusals } from "../work/ownerWork.ts";
import { placesOf } from "../work/teamView.ts";
import {
  accessOf,
  accessSql,
  isOwnerHimself,
  isOwnerLevelSql,
  ownerLevel,
} from "./AvalonAccess.ts";
import {
  awayAt,
  AVALON_NO_QUIET_HOURS,
  leaveAhead,
  storedWorkHours,
} from "../triggers/quietHours.ts";
import { profileSets } from "./profileFields.ts";
import { reholdAfter, validZone } from "../triggers/quietHold.ts";
import {
  companyClosed,
  companyMoney,
  companyName,
  countryNeeded,
  textLocale,
} from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import { closeHeldQuestions } from "../questions/openQuestions.ts";
import { live as liveKey } from "../tasksKey/TasksKeys.ts";
import { staleAsksStranded } from "../connections/strandedAsks.ts";
import { liveScopes } from "../access/liveScopes.ts";
import { leaverBack, leaverCards, leaverChatOwn } from "./leaver.ts";
import { pruneTaskChatsForLostAccess } from "../work/taskDiscuss.ts";
import * as Handovers from "./AvalonHandovers.ts";
import { tellJoined } from "./joined.ts";
import { giveRolesBack, rolesKept, takeRoles } from "./rolesBack.ts";
import { personConnections, revokeMailboxes } from "../connections/ConnectionRows.ts";
import { AvalonConnections, MAILBOX_GONE } from "../connections/ConnectionsService.ts";

const isAvalonError = Schema.is(AvalonChatError);
const isSqlError = Schema.is(PersistenceSqlError);
const decodeScopes = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const sqlError = (operation: string) => (e: unknown) =>
  isAvalonError(e) || isSqlError(e) ? e : toPersistenceSqlError(operation)(e);
type Failure = AvalonChatError | PersistenceSqlError;
const missing = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const denied = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can do that.",
});
const askOwnerForOwner = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask an owner to make changes to an owner.",
});
const askOwnerForLink = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask an owner to make a sign-in link for a teammate.",
});
const askOwnerForSees = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask an owner to choose what a new teammate can see.",
});
const askOwnerForLevel = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask an owner to change who is an owner.",
});
const askOwnerForPlaces = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask an owner to change what a teammate can see.",
});
const askOwnerForSelfRemove = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask an owner to remove your access.",
});
const placesOnTheirPage = new AvalonChatError({
  reason: "invalid_state",
  message: "They are on the team already: switch what they see on their page in Team.",
});
const otherPlaces = new AvalonChatError({
  reason: "not_allowed",
  message:
    "This invite was made with other places. Cancel it in Team and make a new one to change them.",
});
const AVALON_NEW_TEAMMATE_SEES = { clients: true, docs: true, money: false };
/** One spelling, so a retry with the same places matches what the first invite stored. */
const seesJson = (sees: AvalonPersonPlaceSwitches) =>
  JSON.stringify({ clients: sees.clients, docs: sees.docs, money: sees.money });
// Strict: anything but the three switches is not a choice anyone made.
const decodeSees = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonPersonPlaceSwitches), {
  onExcessProperty: "error",
});
const hash = (secret: string) => NodeCrypto.createHash("sha256").update(secret).digest();
const decodePersonRow = Schema.decodeUnknownSync(AvalonPerson);
const decodePerson = (row: Record<string, unknown>) => decodePersonRow(row);
const decodeProfileRow = Schema.decodeUnknownSync(AvalonPersonProfile);
const decodeSettleAfter = Schema.decodeUnknownSync(AvalonChatsSettleAfterHours);
const decodeOpensIn = Schema.decodeUnknownSync(AvalonChatOpensIn);
const decodeQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonPersonQuietHours));
const decodeRoleTags = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonRoleTags));
const decodeProfile = (
  row: {
    readonly personId: string;
    readonly displayName: string;
    readonly handle: string;
    readonly pictureId: string | null;
    readonly roleTags: string;
    readonly skills: string;
    readonly timeZone: string | null;
    readonly workHours: string | null;
    readonly talkStyle: string;
    readonly quietHours: string | null;
    readonly away: string | null;
    readonly awayFrom: string | null;
    readonly removed: number;
  },
  company: string,
  now: number,
) => {
  // An unset field stays off the wire, so the Team list's answer doesn't grow for nothing.
  const { talkStyle, quietHours, away, awayFrom, removed, ...rest } = row;
  const zone = validZone(row.timeZone) ?? company;
  return decodeProfileRow({
    ...rest,
    ...(removed === 1 ? { removed: true } : {}),
    // A leave ends on its day, on their own clock: the profile stops saying it then.
    ...(leaveAhead(row, zone, now)
      ? { awayFrom, awayUntil: away }
      : awayAt(row, zone, now)
        ? { awayUntil: away }
        : {}),
    ...(talkStyle === "" ? {} : { talkStyle }),
    // A stored value that won't read is no value: the company's hours apply, as they do when held.
    ...Option.match(decodeQuiet(quietHours), {
      onNone: () => ({}),
      onSome: (hours) => ({ quietHours: hours }),
    }),
    roleTags: Option.getOrElse(decodeRoleTags(row.roleTags), () => []),
    workHours: storedWorkHours(row.workHours) ?? null,
  });
};

export class AvalonPeople extends Context.Service<
  AvalonPeople,
  {
    readonly createInvite: (
      session: AuthenticatedSession,
      input: AvalonPeopleCreateInviteInput,
    ) => Effect.Effect<AvalonPeopleCreateInviteResult, Failure>;
    readonly listInvites: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<AvalonPeopleListInvitesResult, Failure>;
    readonly revokeInvite: (
      session: AuthenticatedSession,
      input: AvalonPeopleRevokeInviteInput,
    ) => Effect.Effect<{ revoked: boolean }, Failure>;
    readonly lookAtInvite: (
      input: AvalonInviteLook,
    ) => Effect.Effect<AvalonInviteLookResult, Failure>;
    readonly accept: (
      input: AvalonInviteAcceptRequest,
    ) => Effect.Effect<AvalonInviteAcceptResult, Failure>;
    readonly list: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<
      {
        people: ReadonlyArray<AvalonPerson>;
        joined: ReadonlyArray<AvalonPersonId>;
        apart?: ReadonlyArray<AvalonPersonId>;
        /** Owner level only: a member reads names. */
        places?: ReadonlyArray<AvalonPersonPlaces>;
        removed?: AvalonPeopleListResult["removed"];
      },
      Failure
    >;
    readonly listDevices: (
      session: AuthenticatedSession,
      input: AvalonPeopleListDevicesInput,
    ) => Effect.Effect<AvalonPeopleListDevicesResult, Failure>;
    readonly revokeDevice: (
      session: AuthenticatedSession,
      input: AvalonPeopleRevokeDeviceInput,
    ) => Effect.Effect<{ revoked: boolean }, Failure>;
    /** Lets a device signed out on purpose pair again; it signs nothing in. */
    readonly letDeviceBackIn: (
      session: AuthenticatedSession,
      input: AvalonPeopleLetDeviceBackInInput,
    ) => Effect.Effect<{ letBackIn: boolean }, Failure>;
    /** A link for one more of the caller's own devices. */
    readonly linkDevice: (
      session: AuthenticatedSession,
      input: AvalonPeopleLinkDeviceInput,
    ) => Effect.Effect<AvalonPeopleLinkDeviceResult, Failure>;
    readonly removeAccess: (
      session: AuthenticatedSession,
      input: AvalonPeopleRemoveAccessInput,
    ) => Effect.Effect<{ revoked: boolean }, Failure>;
    readonly setGithubLogin: (
      session: AuthenticatedSession,
      input: AvalonPeopleSetGithubLoginInput,
    ) => Effect.Effect<AvalonPerson, Failure>;
    /** Owners change levels; demoting stops their running turns. */
    readonly setAccess: (
      session: AuthenticatedSession,
      input: AvalonPeopleSetAccessInput,
    ) => Effect.Effect<AvalonPerson, Failure>;
    /** The owner or a co-owner switches the places a member sees beyond Tasks. */
    readonly setPlaces: (
      session: AuthenticatedSession,
      input: AvalonPeopleSetPlacesInput,
    ) => Effect.Effect<AvalonPersonPlaces, Failure>;
    /**
     * A person moves a chat to another scope with their own tap (`AvalonScopes.transferScope`): only
     * who runs its scope, only to a scope they are in themselves, never to one person alone.
     */
    readonly transferScope: (
      session: AuthenticatedSession,
      input: AvalonScopeTransferInput,
    ) => Effect.Effect<AvalonScopeTransferResult, Failure>;
    readonly accessMe: (
      session: AuthenticatedSession,
      input: AvalonAccessMeInput,
    ) => Effect.Effect<AvalonAccessMeResult, Failure>;
    readonly profiles: (
      session: AuthenticatedSession,
      orgId: AvalonOrgId,
    ) => Effect.Effect<
      { profiles: ReadonlyArray<AvalonPersonProfile>; ownerPersonId: AvalonPersonId },
      Failure
    >;
    readonly updateProfile: (
      session: AuthenticatedSession,
      input: AvalonPeopleUpdateProfileInput,
    ) => Effect.Effect<AvalonPersonProfile, Failure>;
    /** An owner's own name: what agents call them and teammates see. */
    readonly setOwnerName: (
      session: AuthenticatedSession,
      input: AvalonPeopleSetOwnerNameInput,
    ) => Effect.Effect<AvalonPerson, Failure>;
  }
>()("t3/avalon/people/AvalonPeople") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* AvalonIdentity;
  const sessions = yield* SessionStore;
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const refresh = yield* AvalonRefreshObserver;
  const presence = yield* Effect.serviceOption(AvalonPresence);
  const care = yield* Effect.serviceOption(AvalonHostCare);
  const stop = yield* Effect.serviceOption(AvalonStop);
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const chats = yield* Effect.serviceOption(AvalonChatService);
  const groups = yield* Effect.serviceOption(AvalonGroups);
  // Avalon's clock, as chat writes use it: when they leave sits on the same clock as what was said.
  const instanceClock = yield* Clock.Clock;
  const connections = yield* Effect.serviceOption(AvalonConnections);
  const scopes = liveScopes(sql);
  /**
   * Who is in which scope follows the people, inside the write that changed them: nothing reads
   * a level, a place or an access the write has already taken away.
   */
  const scopesMoved = (orgId: AvalonOrgId, operation: string) =>
    scopes.syncMemberships(orgId).pipe(Effect.mapError(toPersistenceSqlError(operation)));
  const level = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
    ownerLevel(orgId, personId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const holdsPeople = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
    Handovers.holds(orgId, personId, "people").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  /** Only owners manage Team. */
  const owner = Effect.fn("AvalonPeople.requireOwnerLevel")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined || !(yield* level(orgId, caller.personId))) return yield* denied;
    return caller;
  });
  /** The caller, when owner-level or handed `people`. */
  const managesPeople = Effect.fn("AvalonPeople.managesPeople")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined || !(yield* holdsPeople(orgId, caller.personId))) return yield* denied;
    return caller;
  });
  /** Who is asking in this org. */
  const callerIn = Effect.fn("AvalonPeople.callerIn")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined) return yield* denied;
    return caller;
  });
  /** A person sees and removes their own devices; teammates' are owner level or `people`. */
  const deviceViewer = Effect.fn("AvalonPeople.deviceViewer")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const caller = yield* callerIn(session, orgId);
    if (
      isOwnerHimself(identity.owner, caller.personId) &&
      !session.scopes.includes(AuthAccessWriteScope)
    )
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "This session cannot manage devices as the owner.",
      });
    if (caller.personId === personId) return caller;
    if (isOwnerHimself(identity.owner, personId)) return yield* denied;
    const manager = yield* managesPeople(session, orgId);
    yield* targetAllowed(manager, orgId, personId);
    return manager;
  });
  /** A `people` holder acts on teammates only (never an owner or a removed owner); owners act on anyone. */
  const targetAllowed = Effect.fn("AvalonPeople.targetAllowed")(function* (
    caller: { readonly personId: AvalonPersonId },
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    if (yield* level(orgId, caller.personId)) return;
    if (
      isOwnerHimself(identity.owner, personId) ||
      (yield* level(orgId, personId)) ||
      (yield* keptOwner(orgId, personId))
    )
      return yield* askOwnerForOwner;
  });
  /** Removed, whether a new link would bring them back as an owner: then it is an owner's call. */
  const keptOwner = Effect.fn("AvalonPeople.keptOwner")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const [row] = yield* sql<{ kept: string | null }>`SELECT
        json_extract(removed_access_json, '$.access') AS kept
      FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}
        AND removed_at IS NOT NULL`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.keptOwner")),
    );
    return row?.kept === "owner" || row?.kept === "co_owner";
  });
  // Called inside the write transaction, after rechecking the caller's current level.
  const keepOwner = Effect.fn("AvalonPeople.keepOwner")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const others = yield* sql`SELECT 1 FROM avalon_people p WHERE p.org_id = ${orgId}
      AND p.person_id <> ${personId} AND p.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("p"))} LIMIT 1`;
    if (others.length === 0)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Make another teammate an owner first. The team needs at least one owner.",
      });
    if (isOwnerHimself(identity.owner, personId))
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "This account signs in to the host. It must stay an owner.",
      });
  });
  const person = Effect.fn("AvalonPeople.person")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const rows =
      yield* sql`SELECT person_id AS "personId", org_id AS "orgId", handle, display_name AS "displayName",
      github_login AS "githubLogin", ${sql.literal(accessSql("avalon_people"))} AS access, created_at AS "createdAt" FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.person")),
      );
    if (!rows[0]) return yield* missing;
    return decodePerson(rows[0]);
  });
  const uniqueHandle = Effect.fn("AvalonPeople.uniqueHandle")(function* (
    orgId: AvalonOrgId,
    base: string,
    now: number,
  ) {
    const rows = yield* sql<{
      handle: string;
    }>`SELECT handle FROM avalon_people WHERE org_id = ${orgId}
      UNION SELECT handle FROM avalon_people_invites WHERE org_id = ${orgId}
      AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} ORDER BY handle`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.uniqueHandle")),
    );
    const used = new Set(rows.map((row) => row.handle));
    let handle = base;
    for (let n = 2; used.has(handle); n++) {
      const suffix = `-${n}`;
      handle = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    }
    return handle;
  });
  /**
   * A new teammate who is a removed person by name or handle is refused with the offer to bring
   * them back, which a link for that person (`personId`) does; `newPerson` says it is someone else.
   */
  const notRemoved = Effect.fn("AvalonPeople.notRemoved")(function* (
    orgId: AvalonOrgId,
    displayName: string,
    handle: string,
    callerOwner: boolean,
  ) {
    const matches = yield* sql<{ displayName: string; removedAt: number }>`SELECT
        display_name AS "displayName", removed_at AS "removedAt" FROM avalon_people
      WHERE org_id = ${orgId} AND removed_at IS NOT NULL
        AND (lower(trim(display_name)) = ${displayName.trim().toLowerCase()}
          OR lower(handle) = ${handle.toLowerCase()})
      ORDER BY removed_at DESC, person_id LIMIT 2`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.notRemoved")),
    );
    const match = matches[0];
    if (match === undefined) return;
    if (matches.length > 1) {
      return yield* new AvalonChatError({
        reason: "conflict",
        message: callerOwner
          ? `More than one removed teammate matches ${match.displayName}. Open their row in Team to make a new link for the right person, or choose someone else.`
          : `More than one removed teammate matches ${match.displayName}. Ask an owner to make a new link for the right person from Team, or choose someone else.`,
      });
    }
    const zone = yield* ownerZone(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonPeople.notRemoved")),
    );
    const locale = yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const day = formatAvalonWhen(match.removedAt, "date", { zone, locale });
    return yield* new AvalonChatError({
      reason: "conflict",
      message: callerOwner
        ? `Bring back ${match.displayName} (removed ${day})? They were on the team before: make a new link for them from their row in Team, and they get back their chats and what they looked after. Then give them their Spaces again.`
        : `${match.displayName} was on the team before (removed ${day}). Ask an owner to make a new link for them from their row in Team to bring them back, or choose someone else.`,
    });
  });
  const createInvite = Effect.fn("AvalonPeople.createInvite")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleCreateInviteInput,
  ) {
    yield* managesPeople(session, input.orgId);
    const company = yield* companyName(input.orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonPeople.createInvite")),
    );
    const secret = NodeCrypto.randomBytes(32).toString("base64url");
    let inviteId = AvalonInviteId.make(NodeCrypto.randomUUID());
    let now = (yield* DateTime.now).epochMilliseconds;
    let handle =
      input.handle ??
      (input.displayName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") ||
        "member");
    let expiresAt = now;
    const sees = input.sees === undefined ? null : seesJson(input.sees);
    // An unspent invite ends with the session that sent it. The host's own command signs in for
    // just that command; the link it prints is the host's, with no maker.
    const madeBy = session.subject === AVALON_HOST_SUBJECT ? null : session.sessionId;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          now = (yield* DateTime.now).epochMilliseconds;
          const ttlHours = input.ttlHours ?? AVALON_INVITE_DEFAULT_TTL_HOURS;
          expiresAt = now + Math.min(ttlHours, AVALON_INVITE_DEFAULT_TTL_HOURS) * 3600000;
          // Who may invite, and for whom, is read here, so a demotion or take-back that lands first counts.
          // Choosing what a new teammate sees stays owner-level, as `setPlaces` is.
          const caller = yield* managesPeople(session, input.orgId);
          const callerOwner = yield* level(input.orgId, caller.personId);
          if (isOwnerHimself(identity.owner, input.personId))
            return yield* callerOwner ? denied : askOwnerForOwner;
          if (sees !== null && !callerOwner) return yield* askOwnerForSees;
          if (sees !== null && input.personId !== undefined) return yield* placesOnTheirPage;
          if (input.personId === caller.personId)
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "Link your own devices from Your devices.",
            });
          if (input.personId !== undefined) {
            yield* targetAllowed(caller, input.orgId, input.personId);
            if (!callerOwner) return yield* askOwnerForLink;
          }
          if (input.personId) yield* person(input.orgId, input.personId);
          else if (input.newPerson === true) {
            // A retry while the first link is unopened is the same new person, with a fresh secret.
            const [earlier] = yield* sql<{
              inviteId: AvalonInviteId;
              handle: string;
              sees: string | null;
            }>`SELECT invite_id AS "inviteId", handle, sees_json AS sees FROM avalon_people_invites
              WHERE org_id = ${input.orgId} AND person_id IS NULL AND consumed_at IS NULL
                AND revoked_at IS NULL AND expires_at > ${now}
                AND lower(trim(display_name)) = ${input.displayName.trim().toLowerCase()}
              ORDER BY created_at DESC, invite_id LIMIT 1`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonPeople.createInvite")),
            );
            if (earlier !== undefined) {
              if (earlier.sees !== sees) return yield* otherPlaces;
              inviteId = earlier.inviteId;
              handle = earlier.handle;
              // A fresh secret is this caller's say-so for the places too.
              yield* sql`UPDATE avalon_people_invites SET secret_hash = ${hash(secret).toString("hex")},
                expires_at = ${expiresAt}, sees_by_person_id = ${sees === null ? null : caller.personId},
                made_by_session_id = ${madeBy}
                WHERE org_id = ${input.orgId} AND invite_id = ${inviteId}`.pipe(
                Effect.mapError(toPersistenceSqlError("AvalonPeople.createInvite")),
              );
              yield* refresh.touch(input.orgId, "people");
              return;
            }
            handle = yield* uniqueHandle(input.orgId, handle, now);
          } else {
            yield* notRemoved(input.orgId, input.displayName, handle, callerOwner);
            handle = yield* uniqueHandle(input.orgId, handle, now);
          }
          yield* sql`INSERT INTO avalon_people_invites (invite_id, org_id, person_id, display_name, handle, secret_hash, created_at, expires_at, sees_json, sees_by_person_id, made_by_session_id)
        VALUES (${inviteId}, ${input.orgId}, ${input.personId ?? null}, ${input.displayName}, ${handle},
          ${hash(secret).toString("hex")}, ${now}, ${expiresAt}, ${sees}, ${callerOwner && (sees !== null || input.personId !== undefined) ? caller.personId : null}, ${madeBy})`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.createInvite")),
          );
          yield* refresh.touch(input.orgId, "people");
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.createInvite")));
    return {
      inviteId,
      companyName: company,
      secret: `${input.orgId}.${inviteId}.${secret}`,
      displayName: input.displayName,
      handle,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAt)),
    };
  });
  const settleSharedChat = Effect.fn("AvalonPeople.settleSharedChat")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: string;
    readonly personId: AvalonPersonId;
  }) {
    const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
    const withChat = <A, E>(
      effect: Effect.Effect<A, E, SqlClient.SqlClient | AvalonChatRepository | AvalonChatHub>,
    ) =>
      effect.pipe(
        provideSql,
        Effect.provideService(AvalonChatRepository, repo),
        Effect.provideService(AvalonChatHub, hub),
      );
    const joined = yield* onPersonJoined(input).pipe(
      provideSql,
      Effect.mapError(toPersistenceSqlError("AvalonPeople.gainedChat")),
    );
    yield* withChat(settleCards(input)).pipe(
      Effect.catchTags({
        SqlError: (cause) =>
          Effect.fail(toPersistenceSqlError("AvalonPeople.gainedChatCards")(cause)),
      }),
    );
    for (const task of joined.moved)
      yield* withChat(freezeMovedCard({ ...input, ...task })).pipe(
        Effect.catchTags({
          SqlError: (cause) =>
            Effect.fail(toPersistenceSqlError("AvalonPeople.gainedChatTask")(cause)),
        }),
      );
    yield* finishPersonJoin(input, joined, {
      identity,
      repo,
      hub,
      ...(Option.isSome(stop) ? { stop: stop.value } : {}),
      ...(Option.isSome(presence) ? { presence: presence.value } : {}),
    }).pipe(provideSql, Effect.mapError(sqlError("AvalonPeople.gainedChatNotice")));
  });
  const gainedChat = Effect.fn("AvalonPeople.gainedChat")(function* (
    input: {
      readonly orgId: AvalonOrgId;
      readonly chatId: string;
      readonly memberId: string;
      readonly personId: AvalonPersonId;
      readonly leftAt: string;
      readonly demoted: boolean;
    },
    saidWhenLeft: number | undefined,
  ) {
    // Back where nothing was said or changed meanwhile, they read on from where they were.
    // Who runs the group now is no news to hold back.
    const missed =
      saidWhenLeft === undefined ||
      (yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${input.orgId}
        AND chat_id = ${input.chatId} AND (edited_at > ${input.leftAt} OR (seq > ${saidWhenLeft}
          AND substr(message_id, 1, ${STORED_ID.groupOwner.length}) <> ${STORED_ID.groupOwner}))
        LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("AvalonPeople.gainedChatMissed"))))
        .length > 0;
    if (missed)
      yield* recordJoin(sql, { ...input, preserveHistory: true }).pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.gainedChat")),
      );
    // Back as a member in what was the owners' group: what they said stays theirs, as `setAccess`.
    else if (input.demoted)
      yield* advanceSharedFloor(sql, { ...input, groupOnly: true, preserveOwnerFloor: true }).pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.gainedChatFloor")),
      );
    yield* settleSharedChat(input);
  });
  /**
   * The same person let back in: the level, places, leads and chats their access was removed
   * from come back as they were, history included, and their tasks note who let them back.
   * What they could do in Spaces comes back only on the word of `ownerBack`, an owner when they
   * made the link and still one now, and only as `giveRolesBack` says.
   */
  const bringBack = Effect.fn("AvalonPeople.bringBack")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    ownerBack: string | null,
  ) {
    const [gone] = yield* sql<{
      removedAt: number | null;
      was: string | null;
      kept: string | null;
      roles: string | null;
      said: string | null;
    }>`SELECT removed_at AS "removedAt",
        json_extract(removed_access_json, '$.said') AS said,
        json_extract(removed_access_json, '$.roles') AS roles,
        COALESCE(json_extract(removed_access_json, '$.from'),
          json_extract(removed_access_json, '$.access')) AS was,
        json_extract(removed_access_json, '$.access') AS kept
      FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.back")),
    );
    yield* sql`UPDATE avalon_people
      SET access = COALESCE(json_extract(removed_access_json, '$.access'), access),
        sees_clients = COALESCE(json_extract(removed_access_json, '$.clients'), sees_clients),
        sees_money = COALESCE(json_extract(removed_access_json, '$.money'), sees_money),
        removed_access_json = NULL, removed_at = NULL
      WHERE org_id = ${orgId} AND person_id = ${personId}`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.back")),
    );
    yield* scopesMoved(orgId, "AvalonPeople.backScopes");
    const removedAt = gone?.removedAt ?? null;
    if (removedAt === null) return;
    const by =
      ownerBack !== null && (yield* level(orgId, AvalonPersonId.make(ownerBack)))
        ? ownerBack
        : null;
    yield* giveRolesBack({ orgId, personId, by, kept: gone?.roles ?? null, removedAt }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(sqlError("AvalonPeople.backRoles")),
    );
    const leftAt = DateTime.formatIso(DateTime.makeUnsafe(removedAt));
    const demoted = gone?.was === "co_owner" && gone.kept === "member";
    const reopened = yield* reopenEmptied({ orgId, personId, removedAt }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonPeople.backGroups")),
    );
    // Removal stamps each with the same instant, so this undoes that removal and nothing older.
    const restored = yield* sql<{ chatId: string; memberId: string }>`
      UPDATE avalon_chat_members SET left_at = NULL
      WHERE org_id = ${orgId} AND principal_kind = 'person' AND person_id = ${personId}
        AND left_at = ${leftAt}
        -- A group deleted meanwhile stays gone; a settled task's chat keeps its people.
        AND NOT EXISTS (SELECT 1 FROM avalon_chats c WHERE c.org_id = avalon_chat_members.org_id
          AND c.chat_id = avalon_chat_members.chat_id AND c.archived_at IS NOT NULL
          AND c.task_record_id IS NULL)
      RETURNING chat_id AS "chatId", member_id AS "memberId"`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.backChats")),
    );
    const said = new Map(
      (yield* sql<{ chatId: string; seq: number }>`SELECT key AS "chatId", value AS seq
        FROM json_each(${gone?.said ?? "{}"})`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.backSaid")),
      )).map((row) => [row.chatId, row.seq]),
    );
    for (const membership of restored.toSorted((a, b) => a.chatId.localeCompare(b.chatId)))
      yield* gainedChat(
        { orgId, personId, leftAt, demoted, ...membership },
        said.get(membership.chatId),
      );
    for (const chatId of reopened)
      yield* afterPersonLeft(orgId, chatId, DateTime.formatIso(yield* DateTime.now), {
        stop,
        presence,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(AvalonChatRepository, repo),
        Effect.provideService(AvalonChatHub, hub),
      );
    // Made a member while removed: back as one, exactly as `setAccess` would have made them.
    if (demoted)
      yield* closeUngranted({ repo, hub, presence }, orgId, personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    yield* refresh.touch(orgId, "leads");
    // A co-owner talks to every agent in their own chat with it, as `setAccess` opens them.
    if (Option.isSome(chats) && (yield* level(orgId, personId))) {
      const leads = yield* sql<{ agentId: AvalonAgentId }>`SELECT l.agent_id AS "agentId"
        FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        WHERE l.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
        ORDER BY l.agent_id`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.backLeadChats")),
      );
      for (const lead of leads)
        yield* chats.value.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId: lead.agentId },
        );
    }
    if (Option.isSome(chats))
      yield* leaverBack(orgId, yield* person(orgId, personId), chats.value).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(sqlError("AvalonPeople.backLeaver")),
      );
  });
  /** A device still signed in as this person, who the owner has not removed. */
  const deviceLive = Effect.fn("AvalonPeople.deviceLive")(function* (
    orgId: string,
    personId: string,
    sessionId: string,
    now: number,
  ) {
    const rows = yield* sql`SELECT 1 FROM avalon_session_bindings b
      JOIN auth_sessions a ON a.session_id = b.session_id
      JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = b.person_id
      WHERE b.org_id = ${orgId} AND b.person_id = ${personId} AND b.session_id = ${sessionId}
      AND b.revoked_at IS NULL AND a.revoked_at IS NULL
      AND a.expires_at > ${DateTime.formatIso(DateTime.makeUnsafe(now))} AND p.removed_at IS NULL`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.deviceLive")),
    );
    return rows.length > 0;
  });
  /** An invite somebody may still take now, held by its secret or by the secret's digest. */
  const openInvite = Effect.fn("AvalonPeople.openInvite")(function* (
    inviteId: string,
    digest: Buffer,
    now: number,
  ) {
    const { orgId } = identity.owner;
    const [row] = yield* sql<{
      invite_id: string;
      person_id: string | null;
      display_name: string;
      handle: string;
      secret_hash: string;
      made_by_person_id: string | null;
      made_by_session_id: string | null;
      sees_json: string | null;
      sees_by_person_id: string | null;
    }>`SELECT invite_id, person_id, display_name, handle, secret_hash, made_by_person_id,
      made_by_session_id, sees_json, sees_by_person_id FROM avalon_people_invites
      WHERE org_id = ${orgId} AND invite_id = ${inviteId}
      AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} ORDER BY invite_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.openInvite")),
    );
    if (
      !row ||
      isOwnerHimself(identity.owner, row.person_id) ||
      !/^[a-f0-9]{64}$/.test(row.secret_hash) ||
      digest.length !== 32 ||
      !NodeCrypto.timingSafeEqual(digest, Buffer.from(row.secret_hash, "hex"))
    )
      return yield* missing;
    // A person's own link adds a device only while the device that made it is still
    // theirs and signed in: never for someone the owner removed, nor from a removed device.
    const parent = row.made_by_person_id === null ? null : row.made_by_session_id;
    if (row.made_by_person_id !== null) {
      if (
        row.person_id === null ||
        parent === null ||
        !(yield* deviceLive(orgId, row.person_id, parent, now))
      )
        return yield* missing;
    }
    // A teammate invite whose maker was signed out or removed is dead; one whose maker only
    // ran out lives its own week. Deliberately looser than a device's sign-in link
    // (`madeBySignedOutSession`), refused once its maker runs out: links live minutes.
    let inviterId: AvalonPersonId | null = null;
    if (row.made_by_person_id === null && row.made_by_session_id !== null) {
      const [maker] = yield* sql<{ revoked: number; personId: AvalonPersonId | null }>`SELECT
          a.revoked_at IS NOT NULL AS revoked, b.person_id AS "personId"
        FROM auth_sessions a
        LEFT JOIN avalon_session_bindings b ON b.org_id = ${orgId} AND b.session_id = a.session_id
        WHERE a.session_id = ${row.made_by_session_id}`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.inviteMaker")),
      );
      if (
        maker?.revoked === 1 ||
        (maker?.personId != null && !(yield* holdsPeople(orgId, maker.personId)))
      )
        return yield* missing;
      // A session bound to nobody is the owner's own.
      if (maker !== undefined) inviterId = maker.personId ?? identity.owner.personId;
      // A link into an existing person's account only opens while its maker is owner level now.
      const makerId =
        inviterId ??
        (row.sees_by_person_id === null ? null : AvalonPersonId.make(row.sees_by_person_id));
      if (row.person_id !== null && (makerId === null || !(yield* level(orgId, makerId))))
        return yield* missing;
    }
    return { row, parent, inviterId };
  });
  /**
   * Whose invite this is, for whoever holds it, before they take it: the company's name and the
   * inviter's, and nothing else. Every link that can't be taken now gets one same answer. It is
   * asked with the secret's digest, which takes no invite, so looking gives nobody on the way one.
   */
  const lookAtInvite = Effect.fn("AvalonPeople.lookAtInvite")(function* (input: AvalonInviteLook) {
    const { orgId } = identity.owner;
    if (input.orgId !== orgId) return yield* missing;
    const now = (yield* DateTime.now).epochMilliseconds;
    const { inviterId } = yield* openInvite(input.inviteId, Buffer.from(input.digest, "hex"), now);
    const company = yield* companyName(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonPeople.lookAtInvite")),
    );
    const inviter = inviterId === null ? null : (yield* person(orgId, inviterId)).displayName;
    return {
      ...(company === undefined ? {} : { companyName: company }),
      // An owner nobody has named yet is no name to show.
      ...(inviter === null || inviter === AVALON_OWNER_NAME_UNSET ? {} : { inviterName: inviter }),
    } satisfies AvalonInviteLookResult;
  });
  const accept = Effect.fn("AvalonPeople.accept")(function* (input: AvalonInviteAcceptRequest) {
    const parts = input.secret.split(".");
    if (parts.length !== 3 || parts[0] !== identity.owner.orgId) return yield* missing;
    const [orgId, inviteId, secret] = parts as [string, string, string];
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          const { row, parent, inviterId } = yield* openInvite(inviteId, hash(secret), now);
          const consumed = yield* sql`UPDATE avalon_people_invites SET consumed_at = ${now}
        WHERE org_id = ${orgId} AND invite_id = ${row.invite_id} AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} RETURNING invite_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.consume")),
          );
          if (!consumed.length) return yield* missing;
          const personId = AvalonPersonId.make(row.person_id ?? NodeCrypto.randomUUID());
          if (row.person_id)
            yield* bringBack(identity.owner.orgId, personId, row.sees_by_person_id);
          if (!row.person_id) {
            const handle = yield* uniqueHandle(identity.owner.orgId, row.handle, now);
            // A new teammate starts with client names and shared docs, money off, unless the
            // invite chose otherwise and whoever chose is owner-level now, read in this transaction.
            const chosen = row.sees_json === null ? Option.none() : decodeSees(row.sees_json);
            const chooser = row.sees_by_person_id;
            const granted =
              Option.isSome(chosen) &&
              chooser !== null &&
              (yield* level(identity.owner.orgId, AvalonPersonId.make(chooser)));
            const sees = granted ? chosen.value : AVALON_NEW_TEAMMATE_SEES;
            yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
            sees_clients, sees_money)
          VALUES (${personId}, ${orgId}, ${handle}, ${row.display_name}, ${DateTime.formatIso(DateTime.makeUnsafe(now))}, 'member',
            ${sees.clients ? 1 : 0}, ${sees.money ? 1 : 0})`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonPeople.insertPerson")),
            );
            yield* scopesMoved(identity.owner.orgId, "AvalonPeople.insertPersonScopes");
          }
          const member = yield* person(identity.owner.orgId, personId);
          const issued = yield* sessions
            .issue({
              scopes: [AuthAvalonChatScope],
              subject: AVALON_MEMBER_SUBJECT,
              ttl: AVALON_MEMBER_SESSION_TTL,
              client: {
                label: input.label ?? row.display_name,
                deviceType: input.deviceType ?? "mobile",
              },
            })
            .pipe(Effect.mapError(toPersistenceSqlError("AvalonPeople.issue")));
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at,
          parent_session_id, link_id)
          VALUES (${issued.sessionId}, ${orgId}, ${personId}, ${now}, ${parent}, ${row.invite_id})`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.bind")),
          );
          yield* sql`INSERT INTO avalon_auth_paired_sessions (session_id, via, created_at)
            VALUES (${issued.sessionId}, 'one-time-token', ${now})`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.pair")),
          );
          yield* refresh.touch(identity.owner.orgId, "people");
          // Their chat with the Team agent. A teammate restricted from it still joins, without one.
          if (Option.isSome(chats)) {
            const teamAgent = yield* LeadAccess.teamAgent(member.orgId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("AvalonPeople.teamAgent")),
            );
            if (
              teamAgent !== null &&
              (yield* Reach.reaches(
                member.orgId,
                Reach.person(personId),
                Reach.agent(teamAgent),
              ).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(toPersistenceSqlError("AvalonPeople.teamAgentReach")),
              ))
            )
              yield* chats.value.createDirect(
                { _tag: "person", orgId: member.orgId, personId },
                { orgId: member.orgId, agentId: teamAgent },
              );
          }
          // A recovery code's own link names no maker: using the code already alerted its owner.
          const made = parent ?? inviterId ?? row.sees_by_person_id;
          if (row.person_id !== null && made !== null)
            // Someone else signing in as them rings through quiet hours, on their other devices.
            yield* tellDevice(member.orgId, personId, {
              id: `device-linked:${issued.sessionId}`,
              title: "New device linked",
              line: "If it wasn't you, remove it",
              to: { _tag: "device", personId, deviceId: issued.sessionId },
              loud: "urgent",
            });
          if (parent !== null && !isOwnerHimself(identity.owner, personId))
            yield* tellDevice(member.orgId, identity.owner.personId, {
              id: `device-linked-owner:${issued.sessionId}`,
              title: "New device linked",
              line: `By ${member.displayName}. If that's unexpected, remove their access in Settings → Team.`,
              to: { _tag: "person", personId },
              loud: "silent",
            });
          // A link someone else, or the host, made for them signs in whoever opens it, the maker too.
          const hostLink =
            row.made_by_person_id === null &&
            row.made_by_session_id === null &&
            row.sees_by_person_id !== null;
          if (row.person_id !== null && parent === null && (inviterId !== null || hostLink))
            yield* tellOwners({
              orgId: member.orgId,
              coOwners: true,
              except: inviterId === null ? [personId] : [inviterId, personId],
              news: {
                id: `device-linked-owner:${issued.sessionId}`,
                title: "New device linked",
                line: `For ${member.displayName}, with a link ${
                  inviterId === null
                    ? "made on the host"
                    : `${(yield* person(member.orgId, inviterId)).displayName} made`
                }. If that's unexpected, remove it in Settings → Team.`,
                to: { _tag: "person", personId },
              },
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(sqlError("AvalonPeople.tellLinked")),
            );
          if (Option.isSome(groups)) yield* groups.value.joinCompany(member.orgId, personId);
          // Nobody is kept out because the owners couldn't be told.
          if (row.person_id === null)
            yield* tellJoined({ orgId: member.orgId, personId, name: member.displayName }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon Flow couldn't tell the owners who joined", { cause }),
              ),
            );
          return {
            orgId: member.orgId,
            person: member,
            sessionId: issued.sessionId,
            accessToken: issued.token,
            expiresAt: DateTime.formatIso(issued.expiresAt),
          };
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.accept")));
  });
  const list = Effect.fn("AvalonPeople.list")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined) return yield* denied;
    const isOwner = yield* level(orgId, caller.personId);
    const full = isOwner || (yield* holdsPeople(orgId, caller.personId));
    const rows =
      yield* sql`SELECT person_id AS "personId", org_id AS "orgId", handle, display_name AS "displayName",
      github_login AS "githubLogin", ${sql.literal(accessSql("avalon_people"))} AS access, created_at AS "createdAt" FROM avalon_people WHERE org_id = ${orgId} ORDER BY handle, person_id`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonPeople.list")),
      );
    const joined = yield* signedInPeople(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonPeople.joined")),
    );
    // The owner opens Avalon from their own session, never a teammate's binding, and is always there.
    const reachable = [...new Set([identity.owner.personId, ...joined])].toSorted();
    const people = rows.map(decodePerson);
    // Who this teammate may not message, as `Reach.mayReach` answers "restricted": both live,
    // neither owner level, and a live limit on the pair, in one read.
    const apart = isOwner
      ? undefined
      : yield* sql<{ personId: AvalonPersonId }>`SELECT p.person_id AS "personId"
          FROM avalon_people p JOIN avalon_people c ON c.org_id = p.org_id
            AND c.person_id = ${caller.personId}
          WHERE p.org_id = ${orgId} AND p.person_id <> c.person_id
            AND p.removed_at IS NULL AND c.removed_at IS NULL
            AND NOT ${sql.literal(isOwnerLevelSql("p"))} AND NOT ${sql.literal(isOwnerLevelSql("c"))}
            AND EXISTS (SELECT 1 FROM avalon_reach_limits rl WHERE rl.org_id = p.org_id
              AND rl.one_kind = 'person' AND rl.other_kind = 'person' AND rl.lifted_at IS NULL
              AND ((rl.one_id = c.person_id AND rl.other_id = p.person_id)
                OR (rl.one_id = p.person_id AND rl.other_id = c.person_id)))
          ORDER BY p.handle, p.person_id`.pipe(
          Effect.map((found) => found.map((row) => row.personId)),
          Effect.mapError(toPersistenceSqlError("AvalonPeople.apart")),
        );
    // A member reads who is on the team, as their profiles already say, and who the owner is;
    // everyone else's access and places stay owner level or `people`.
    if (!full) {
      return {
        people: people.map(({ access, ...one }) => ({
          ...one,
          ...(avalonOwnerLevel(access) ? { access } : {}),
          githubLogin: null,
        })),
        joined: reachable,
        apart: apart ?? [],
      };
    }
    const places = yield* Effect.forEach(
      isOwner ? people : people.filter((one) => one.access === "member"),
      (one) => placesFor(orgId, one.personId),
    );
    const kept = yield* sql<{
      personId: AvalonPersonId;
      access: string | null;
    }>`SELECT person_id AS "personId", json_extract(removed_access_json, '$.access') AS access
      FROM avalon_people WHERE org_id = ${orgId} AND removed_at IS NOT NULL ORDER BY person_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.listRemoved")),
    );
    const removed = kept.map(({ personId, access }) => ({
      personId,
      ...(isOwner && (access === "co_owner" || access === "member") ? { access } : {}),
    }));
    const handovers = isOwner
      ? yield* Handovers.list(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))
      : [];
    return {
      people: isOwner
        ? people
        : people.map((one) =>
            one.access === "owner" || one.access === "co_owner"
              ? { ...one, githubLogin: null }
              : one,
          ),
      joined: reachable,
      ...(apart === undefined ? {} : { apart }),
      places,
      removed,
      ...(handovers.length === 0 ? {} : { handovers }),
    };
  });
  const placesFor = Effect.fn("AvalonPeople.placesFor")(
    function* (orgId: AvalonOrgId, personId: AvalonPersonId) {
      const places = yield* placesOf(orgId, personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      // Removed, their switches are the places a new link brings back.
      const [kept] = yield* sql<{ clients: number | null; money: number | null }>`SELECT
        json_extract(removed_access_json, '$.clients') AS clients,
        json_extract(removed_access_json, '$.money') AS money
      FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}
        AND removed_at IS NOT NULL`;
      return {
        personId,
        clients: kept === undefined ? places.clients : kept.clients === 1,
        // Files is everyone's; kept on the wire for apps that still show the switch.
        docs: true,
        money: kept === undefined ? places.money : kept.money === 1,
      } satisfies AvalonPersonPlaces;
    },
    Effect.mapError(toPersistenceSqlError("AvalonPeople.places")),
  );
  const listInvites = Effect.fn("AvalonPeople.listInvites")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    yield* managesPeople(session, orgId);
    const now = (yield* DateTime.now).epochMilliseconds;
    const rows = yield* sql<{
      inviteId: AvalonInviteId;
      personId: AvalonPersonId | null;
      displayName: string;
      handle: string;
      createdAt: number;
      expiresAt: number;
    }>`SELECT invite_id AS "inviteId", person_id AS "personId", display_name AS "displayName", handle,
      created_at AS "createdAt", expires_at AS "expiresAt" FROM avalon_people_invites WHERE org_id = ${orgId}
      AND made_by_person_id IS NULL AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} ORDER BY created_at, invite_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.listInvites")),
    );
    return {
      invites: rows.map((row) => ({
        ...row,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(row.createdAt)),
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(row.expiresAt)),
      })),
    };
  });
  const revokeInvite = Effect.fn("AvalonPeople.revokeInvite")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleRevokeInviteInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* managesPeople(session, input.orgId);
          const now = (yield* DateTime.now).epochMilliseconds;
          const rows = yield* sql`UPDATE avalon_people_invites SET revoked_at = ${now}
            WHERE org_id = ${input.orgId} AND invite_id = ${input.inviteId} AND made_by_person_id IS NULL
            AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} RETURNING invite_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.revokeInvite")),
          );
          if (!rows.length) return yield* missing;
          yield* refresh.touch(input.orgId, "people");
          return { revoked: true };
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.revokeInvite")));
  });
  /** A device's unspent teammate join links: what removing or signing it out ends. */
  const openInvitesFrom = (orgId: AvalonOrgId, sessionId: Statement.Fragment, now: number) =>
    sql`(SELECT COUNT(*) FROM avalon_people_invites i WHERE i.org_id = ${orgId}
      AND i.made_by_session_id = ${sessionId} AND i.made_by_person_id IS NULL
      AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ${now})`;
  const deviceRows = Effect.fn("AvalonPeople.deviceRows")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const now = (yield* DateTime.now).epochMilliseconds;
    return yield* sql<{
      session_id: AuthSessionId;
      parent_session_id: AuthSessionId | null;
      link_id: AvalonInviteId | null;
      bound_at: number;
      revoked_at: number | null;
      session_revoked_at: string | null;
      client_label: string | null;
      client_device_type: string | null;
      expires_at: string | null;
      last_connected_at: string | null;
      keys_made: number;
      invites_made: number;
    }>`SELECT b.session_id, b.parent_session_id, b.link_id, b.bound_at, b.revoked_at,
        a.revoked_at AS session_revoked_at, a.client_label, a.client_device_type, a.expires_at,
        a.last_connected_at, (SELECT COUNT(*) FROM avalon_tasks_keys k WHERE k.org_id = b.org_id
          AND k.person_id = b.person_id AND k.made_by_session_id = b.session_id
          AND ${liveKey(sql, now)}) AS keys_made,
        ${openInvitesFrom(orgId, sql`b.session_id`, now)} AS invites_made FROM avalon_session_bindings b
        LEFT JOIN auth_sessions a ON a.session_id = b.session_id
        WHERE b.org_id = ${orgId} AND b.person_id = ${personId} ORDER BY b.bound_at, b.session_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.listDevices")),
    );
  });
  const shownDeviceName = (label: string | null, deviceType: string | null): string => {
    const clean = label === null ? "" : avalonShownClientLabel(label).replace(/\s+/g, " ").trim();
    if (clean.length > 0) return clean;
    if (deviceType === "mobile") return "Phone";
    if (deviceType === "desktop") return "Computer";
    return "Device";
  };
  const tellDevice = (orgId: AvalonOrgId, personId: AvalonPersonId, news: News) =>
    tell({ orgId, personId, news: [news] }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(sqlError("AvalonPeople.tellDevice")),
    );
  const deviceRemoved = (sessionId: string, personId: AvalonPersonId, gone: string, from: string) =>
    ({
      id: `device-removed:${sessionId}`,
      title: `${gone} signed out`,
      line: `From ${from}. If that wasn't you, check your devices.`,
      to: { _tag: "person", personId },
    }) satisfies News;
  /** Whether the caller reaches this person's devices as the owner level, not as themself. */
  const asOwnerLevel = (caller: { readonly personId: AvalonPersonId }, personId: AvalonPersonId) =>
    caller.personId !== personId;
  const pairedOwnerDevices = Effect.fn("AvalonPeople.pairedOwnerDevices")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    const active = yield* sessions
      .listActive()
      .pipe(Effect.mapError(sqlError("AvalonPeople.ownerDevices")));
    const candidates = active.filter((device) => {
      if (device.sessionId === session.sessionId) return true;
      const granted = device.permissions ?? device.scopes;
      return (
        !granted.includes(AuthAvalonChatScope) &&
        AuthStandardClientScopes.every((scope) => granted.includes(scope))
      );
    });
    if (candidates.length === 0) return [];
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{ sessionId: AuthSessionId; keysMade: number; invitesMade: number }>`
      SELECT a.session_id AS "sessionId", (SELECT COUNT(*) FROM avalon_tasks_keys k
        WHERE k.org_id = ${orgId} AND k.person_id = ${identity.owner.personId}
          AND k.made_by_session_id = a.session_id AND ${liveKey(sql, now)}) AS "keysMade",
        ${openInvitesFrom(orgId, sql`a.session_id`, now)} AS "invitesMade"
      FROM auth_sessions a
      LEFT JOIN avalon_auth_paired_sessions p ON p.session_id = a.session_id
      WHERE a.session_id IN ${sql.in(candidates.map((device) => device.sessionId))}
        AND (a.session_id = ${session.sessionId} OR p.session_id IS NOT NULL)
    `.pipe(Effect.mapError(sqlError("AvalonPeople.ownerDevices")));
    const paired = new Map(rows.map((row) => [row.sessionId, row]));
    return candidates.flatMap((device) => {
      const made = paired.get(device.sessionId);
      if (made === undefined) return [];
      const current = device.sessionId === session.sessionId;
      return [
        {
          sessionId: device.sessionId,
          label: device.client.label ?? null,
          deviceType: device.client.deviceType,
          boundAt: DateTime.formatIso(device.issuedAt),
          expiresAt: DateTime.formatIso(device.expiresAt),
          revokedAt: null,
          lastConnectedAt:
            device.lastConnectedAt === null ? null : DateTime.formatIso(device.lastConnectedAt),
          current,
          linkedFrom: null,
          linkId: null,
          removable: !current,
          keysMade: made.keysMade,
          invitesMade: made.invitesMade,
        },
      ];
    });
  });
  /** As `pairedOwnerDevices`: a standard session, never a teammate's chat or a key's. */
  const ownerScoped = (scopes: string) => {
    const granted: ReadonlyArray<string> = Option.getOrElse(
      decodeScopes(scopes),
      (): ReadonlyArray<string> => [],
    );
    return (
      !granted.includes(AuthAvalonChatScope) &&
      AuthStandardClientScopes.every((scope) => granted.includes(scope))
    );
  };
  /**
   * Whether a session is the owner's device row: the newest owner-scope session on its device key,
   * as the owner's list draws it. A later narrower session doesn't replace it; a later pairing does.
   */
  const ownerKeyedDevice = Effect.fn("AvalonPeople.ownerKeyedDevice")(function* (
    sessionId: string,
  ) {
    const rows = yield* sql<{ session_id: string; scopes: string }>`SELECT s.session_id, s.scopes
      FROM avalon_auth_session_keys k JOIN auth_sessions s ON s.session_id = k.session_id
      WHERE k.proof_key_thumbprint = (SELECT proof_key_thumbprint FROM avalon_auth_session_keys
          WHERE session_id = ${sessionId})
        AND s.subject <> ${AVALON_MEMBER_SUBJECT}
      ORDER BY s.issued_at DESC, s.session_id DESC`.pipe(
      Effect.mapError(sqlError("AvalonPeople.ownerKeyedDevice")),
    );
    return rows.find((row) => ownerScoped(row.scopes))?.session_id === sessionId;
  });
  /** Each device key's newest session among a person's `rows` (oldest first): that key's row. */
  const newestOnKeys = Effect.fn("AvalonPeople.newestOnKeys")(function* (
    rows: ReadonlyArray<{ readonly session_id: string }>,
  ) {
    const keyed =
      rows.length === 0
        ? []
        : yield* sql<{ session_id: string; key: string }>`SELECT session_id,
              proof_key_thumbprint AS key FROM avalon_auth_session_keys
            WHERE session_id IN ${sql.in(rows.map((row) => row.session_id))}`.pipe(
            Effect.mapError(sqlError("AvalonPeople.newestOnKeys")),
          );
    const keyOf = new Map(keyed.map((row) => [row.session_id, row.key]));
    const newest = new Map<string, string>();
    for (const row of rows) {
      const key = keyOf.get(row.session_id);
      if (key !== undefined) newest.set(key, row.session_id);
    }
    return newest;
  });
  /** A person still in the company: a removed person's devices are neither shown kept out nor let in. */
  const present = Effect.fn("AvalonPeople.present")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const rows = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId}
      AND person_id = ${personId} AND removed_at IS NULL`.pipe(
      Effect.mapError(sqlError("AvalonPeople.present")),
    );
    return rows.length > 0;
  });
  /**
   * The owner's own devices signed out on purpose and still kept out (`proofKeyRevoked`, as the
   * lift reads it), one per device key: its newest owner session, however narrow a later one is.
   * Signing out drops their pairing marks, so they are found by their keys.
   */
  const blockedOwnerDevices = Effect.fn("AvalonPeople.blockedOwnerDevices")(function* () {
    const rows = yield* sql<{
      sessionId: AuthSessionId;
      scopes: string;
      label: string | null;
      deviceType: string | null;
      issuedAt: string;
      expiresAt: string;
      revokedAt: string | null;
      lastConnectedAt: string | null;
      key: string;
      since: number | null;
    }>`SELECT s.session_id AS "sessionId", s.scopes, s.client_label AS label,
        s.client_device_type AS "deviceType", s.issued_at AS "issuedAt", s.expires_at AS "expiresAt",
        s.revoked_at AS "revokedAt", s.last_connected_at AS "lastConnectedAt",
        k.proof_key_thumbprint AS key, ${keptOutSince(sql, sql`k.proof_key_thumbprint`)} AS since
      FROM avalon_auth_session_keys k JOIN auth_sessions s ON s.session_id = k.session_id
      WHERE s.subject <> ${AVALON_MEMBER_SUBJECT}
        AND ${proofKeyRevoked(sql, sql`k.proof_key_thumbprint`)}
      ORDER BY s.issued_at DESC, s.session_id DESC`.pipe(
      Effect.mapError(sqlError("AvalonPeople.blockedOwnerDevices")),
    );
    // Each key's newest owner-scope session is its row, as the lift reads it (`ownerKeyedDevice`).
    const shown = new Set<string>();
    return rows.flatMap((row) => {
      if (!ownerScoped(row.scopes) || shown.has(row.key)) return [];
      shown.add(row.key);
      if (row.revokedAt === null) return [];
      return [
        {
          sessionId: row.sessionId,
          label: row.label,
          deviceType: row.deviceType,
          boundAt: row.issuedAt,
          expiresAt: row.expiresAt,
          revokedAt: row.revokedAt,
          lastConnectedAt: row.lastConnectedAt,
          current: false,
          linkedFrom: null,
          linkId: null,
          removable: false,
          keysMade: 0,
          invitesMade: 0,
          blocked: true,
          ...(row.since === null ? {} : { keptOutSince: row.since }),
        },
      ];
    });
  });
  const listDevices = Effect.fn("AvalonPeople.listDevices")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleListDevicesInput,
  ) {
    const caller = yield* deviceViewer(session, input.orgId, input.personId);
    if (isOwnerHimself(identity.owner, caller.personId) && caller.personId === input.personId)
      return {
        devices: [
          ...(yield* pairedOwnerDevices(session, input.orgId)),
          ...(yield* blockedOwnerDevices()),
        ],
      };
    yield* person(input.orgId, input.personId);
    const rows = yield* deviceRows(input.orgId, input.personId);
    // Signed out on purpose and kept out, by the reading the lift uses: each device key's newest
    // session (rows run oldest first, ties as the owner's list breaks them), offering Let back in
    // with the sign-out it was shown for.
    const blocked = new Map<string, number | null>();
    if (yield* present(input.orgId, input.personId))
      for (const sessionId of (yield* newestOnKeys(rows)).values()) {
        const state = yield* deviceBlockState(sessionId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(sqlError("AvalonPeople.deviceBlockState")),
        );
        if (state.state === "blocked") blocked.set(sessionId, state.since);
      }
    return {
      devices: rows.map((r) => {
        // Signed out by any path, binding or session: the list never shows it as signed in.
        const revokedAt =
          r.revoked_at ?? (r.session_revoked_at === null ? null : r.session_revoked_at);
        return {
          sessionId: r.session_id,
          label: r.client_label === null ? null : avalonShownClientLabel(r.client_label),
          deviceType: r.client_device_type,
          boundAt: DateTime.formatIso(DateTime.makeUnsafe(r.bound_at)),
          expiresAt: r.expires_at,
          revokedAt: revokedAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(revokedAt)),
          lastConnectedAt: r.last_connected_at,
          current: r.session_id === session.sessionId,
          linkedFrom: r.parent_session_id,
          linkId: r.link_id,
          removable: true,
          keysMade: r.keys_made,
          invitesMade: r.invites_made,
          ...(blocked.has(r.session_id)
            ? {
                blocked: true,
                ...(blocked.get(r.session_id) == null
                  ? {}
                  : { keptOutSince: blocked.get(r.session_id)! }),
              }
            : {}),
        };
      }),
    };
  });
  const revokeDevice = Effect.fn("AvalonPeople.revokeDevice")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleRevokeDeviceInput,
  ) {
    if (isOwnerHimself(identity.owner, input.personId)) {
      yield* deviceViewer(session, input.orgId, input.personId);
      const devices = yield* pairedOwnerDevices(session, input.orgId);
      const target = devices.find(
        (device) => device.sessionId === input.sessionId && device.removable,
      );
      if (target === undefined) return yield* missing;
      if (Option.isNone(auth))
        return yield* new AvalonChatError({
          reason: "unavailable",
          message: "Avalon Flow is unavailable.",
        });
      const revoked = yield* auth.value
        .revokeClientSession(session.sessionId, input.sessionId)
        .pipe(
          Effect.mapError((cause) =>
            cause._tag === "ServerAuthForbiddenOperationError"
              ? new AvalonChatError({
                  reason: "not_allowed",
                  message: "You cannot remove the device you are using.",
                })
              : toPersistenceSqlError("AvalonPeople.revokeOwnerDevice")(cause),
          ),
        );
      if (revoked) {
        yield* refresh.touch(input.orgId, "people");
        const from = devices.find((device) => device.current);
        // The device is already signed out: a notice that cannot be posted must not fail the call.
        if (from !== undefined && from.sessionId !== input.sessionId) {
          yield* tellDevice(
            input.orgId,
            input.personId,
            deviceRemoved(
              input.sessionId,
              input.personId,
              shownDeviceName(target.label, target.deviceType),
              shownDeviceName(from.label, from.deviceType),
            ),
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon Flow could not post the device-removed notice", {
                cause,
              }),
            ),
          );
        }
      }
      return { revoked };
    }
    const gone = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion or removal that lands first counts.
          const caller = yield* deviceViewer(session, input.orgId, input.personId);
          const now = (yield* DateTime.now).epochMilliseconds;
          yield* person(input.orgId, input.personId);
          // As in linkDevice: a device signed out a moment ago removes nothing.
          if (
            !asOwnerLevel(caller, input.personId) &&
            !(yield* deviceLive(input.orgId, caller.personId, session.sessionId, now))
          )
            return yield* denied;
          const rows = yield* deviceRows(input.orgId, input.personId);
          const target = rows.find((r) => r.session_id === input.sessionId);
          if (target === undefined || target.revoked_at !== null) return yield* missing;
          const bound = yield* sql`UPDATE avalon_session_bindings SET revoked_at = ${now}
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
            AND session_id = ${input.sessionId} AND revoked_at IS NULL RETURNING session_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.revoke")),
          );
          // Signing the session out ends only this device, its open links, and its coding keys.
          yield* sessions
            .revoke(input.sessionId)
            .pipe(Effect.mapError(toPersistenceSqlError("AvalonPeople.revokeSession")));
          if (
            bound.length > 0 &&
            caller.personId === input.personId &&
            input.sessionId !== session.sessionId
          ) {
            const from = rows.find((r) => r.session_id === session.sessionId);
            yield* tellDevice(
              input.orgId,
              input.personId,
              deviceRemoved(
                input.sessionId,
                input.personId,
                shownDeviceName(target.client_label, target.client_device_type),
                shownDeviceName(from?.client_label ?? null, from?.client_device_type ?? null),
              ),
            );
          }
          yield* refresh.touch(input.orgId, "people");
          return bound;
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.revokeDevice")));
    return { revoked: gone.length > 0 };
  });
  /**
   * An owner lets a device that was signed out on purpose pair again: its key's block is lifted
   * (`letBackIn`), nothing more. Only from a session that manages access (the RPC's scope, read
   * again here) and only by the owner level, for the devices it may sign out; the owner's own
   * devices are the owner's alone.
   */
  const letDeviceBackIn = Effect.fn("AvalonPeople.letDeviceBackIn")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleLetDeviceBackInInput,
  ) {
    if (!session.scopes.includes(AuthAccessWriteScope))
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "This session cannot let devices back in.",
      });
    // Who may, whose device, and the lift: one transaction, so a sign-out or a change of access
    // that lands meanwhile is seen before anything is written.
    const outcome = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const caller = yield* owner(session, input.orgId);
          if (isOwnerHimself(identity.owner, input.personId)) {
            if (!isOwnerHimself(identity.owner, caller.personId)) return yield* denied;
            if (!(yield* ownerKeyedDevice(input.sessionId))) return yield* missing;
          } else {
            yield* person(input.orgId, input.personId);
            if (!(yield* present(input.orgId, input.personId))) return yield* missing;
            const rows = yield* deviceRows(input.orgId, input.personId);
            const newest = yield* newestOnKeys(rows);
            if (![...newest.values()].includes(input.sessionId)) return yield* missing;
          }
          return yield* letBackIn(input.sessionId, input.keptOutSince ?? null).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(sqlError("AvalonPeople.letDeviceBackIn")),
          );
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.letDeviceBackIn")));
    // A row drawn before a newer session on that device: what it names is no longer the device's state.
    if (outcome === "stale") return yield* missing;
    if (outcome === "lifted") yield* refresh.touch(input.orgId, "people");
    return { letBackIn: outcome === "lifted" };
  });
  const linkDevice = Effect.fn("AvalonPeople.linkDevice")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleLinkDeviceInput,
  ) {
    const caller = yield* callerIn(session, input.orgId);
    // The owner's own devices pair with T3 Code; a link would make the owner a teammate.
    if (isOwnerHimself(identity.owner, caller.personId))
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Link devices for this account from Settings, Sharing & access.",
      });
    const secret = NodeCrypto.randomBytes(32).toString("base64url");
    const inviteId = AvalonInviteId.make(NodeCrypto.randomUUID());
    const expiresAt = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          const expiresAt = now + AVALON_DEVICE_LINK_TTL_MINUTES * 60_000;
          // Checked here, not when the caller resolved: a "Remove access" or a removed device
          // that lands first leaves nothing to link from.
          if (!(yield* deviceLive(input.orgId, caller.personId, session.sessionId, now)))
            return yield* denied;
          const me = yield* person(input.orgId, caller.personId);
          // One open link per device: a new one replaces the last this device made, and no
          // other device can cancel it.
          yield* sql`UPDATE avalon_people_invites SET revoked_at = ${now}
            WHERE org_id = ${input.orgId} AND made_by_session_id = ${session.sessionId}
            AND made_by_person_id IS NOT NULL AND consumed_at IS NULL AND revoked_at IS NULL`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.replaceLink")),
          );
          yield* sql`INSERT INTO avalon_people_invites (invite_id, org_id, person_id, display_name, handle,
            secret_hash, made_by_person_id, made_by_session_id, created_at, expires_at)
            VALUES (${inviteId}, ${input.orgId}, ${caller.personId}, ${me.displayName}, ${me.handle},
            ${hash(secret).toString("hex")}, ${caller.personId}, ${session.sessionId},
            ${now}, ${expiresAt})`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.linkDevice")),
          );
          return expiresAt;
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.linkDevice")));
    return {
      linkId: inviteId,
      secret: `${input.orgId}.${inviteId}.${secret}`,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAt)),
    };
  });
  /**
   * Takes away the person's access: links, sessions, chats, leads, pushes and every turn or event
   * that answers them. Their open tasks, deals and clients stay in their name, each saying who
   * removed them; the owner level gets one card to give the clients' part away (`leaver.ts`).
   * A new link for the same person (`accept`) brings back exactly what they had.
   */
  const removeAccess = Effect.fn("AvalonPeople.removeAccess")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleRemoveAccessInput,
  ) {
    // Their own mailboxes are revoked inside, under the fence a send's hand-off takes.
    const mailboxIds = (yield* personConnections(input.orgId, input.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(sqlError("AvalonPeople.removeAccessMailboxes")),
    )).map((row) => row.connectionId);
    const removed = yield* Option.isSome(connections)
      ? connections.value.fenced(mailboxIds, removeAccessIn(session, input))
      : removeAccessIn(session, input);
    if (Option.isSome(connections)) yield* connections.value.forgetSignIns(input.personId);
    return removed;
  });
  const removeAccessIn = Effect.fnUntraced(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleRemoveAccessInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion, removal or take-back that lands first counts.
          const caller = yield* managesPeople(session, input.orgId);
          yield* targetAllowed(caller, input.orgId, input.personId);
          if (caller.personId === input.personId && !(yield* level(input.orgId, caller.personId)))
            return yield* askOwnerForSelfRemove;
          const now = yield* instanceClock.currentTimeMillis;
          const gone = yield* person(input.orgId, input.personId);
          if (avalonOwnerLevel(gone.access)) yield* keepOwner(input.orgId, input.personId);
          const [earlier] = yield* sql<{ removedAt: number | null }>`SELECT
              removed_at AS "removedAt" FROM avalon_people
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessEarlier")),
          );
          // Already removed: what was kept and its instant stay, so `bringBack` still finds all
          // it closed; what has opened since closes at that same instant.
          const before = earlier?.removedAt ?? null;
          const removedAt = before ?? now;
          const leftAt = DateTime.formatIso(DateTime.makeUnsafe(removedAt));
          if (before === null) {
            // Removed, they hold no level anywhere; what they had is kept for a new link to restore.
            yield* sql`UPDATE avalon_people SET removed_access_json = json_object('access', access,
                'clients', sees_clients, 'money', sees_money,
                'roles', ${rolesKept(sql, input.orgId, input.personId)}),
                access = 'member', sees_clients = 1, sees_money = 0,
                removed_at = ${now}
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessReset")),
            );
            yield* scopesMoved(input.orgId, "AvalonPeople.removeAccessScopes");
            yield* Handovers.forget(input.orgId, input.personId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            if (Option.isSome(chats))
              yield* chats.value
                .mootAsks({
                  orgId: input.orgId,
                  reason: { kind: "person_removed", personId: input.personId },
                })
                .pipe(Effect.mapError(sqlError("AvalonPeople.removeAccessAsks")));
            if (gone.access === "co_owner") yield* closeStranded(input.orgId, gone);
            if (Option.isSome(chats))
              yield* leaverCards({ orgId: input.orgId, gone, removedAt: now }).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.provideService(AvalonChatService, chats.value),
                Effect.provideService(AvalonIdentity, identity),
                Effect.catchCause((cause) =>
                  Effect.logWarning("Avalon couldn't ask who takes what a leaver looked after", {
                    cause,
                  }),
                ),
              );
            yield* leaverChatOwn({ orgId: input.orgId, gone, removedAt: now }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(AvalonRefreshObserver, refresh),
              Effect.provideService(AvalonChatRepository, repo),
              Effect.provideService(AvalonChatHub, hub),
              Effect.mapError(sqlError("AvalonPeople.removeAccessChatOwn")),
            );
            yield* pruneTaskChatsForLostAccess(input.orgId, [input.personId]).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(AvalonChatRepository, repo),
              Effect.provideService(AvalonChatHub, hub),
            );
          }
          // An unused link would let them straight back in.
          yield* sql`UPDATE avalon_people_invites SET revoked_at = ${now}
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND consumed_at IS NULL
        AND revoked_at IS NULL`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessInvites")),
          );
          const rows = yield* sql<{
            session_id: AuthSessionId;
          }>`UPDATE avalon_session_bindings SET revoked_at = ${now}
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND revoked_at IS NULL
        RETURNING session_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccess")),
          );
          const keys = yield* sql<{
            session_id: AuthSessionId;
          }>`UPDATE avalon_tasks_keys SET revoked_at = ${now}
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND revoked_at IS NULL
        RETURNING session_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessKeys")),
          );
          yield* Effect.forEach([...rows, ...keys], (row) =>
            sessions
              .revoke(row.session_id)
              .pipe(Effect.mapError(toPersistenceSqlError("AvalonPeople.revokeSession"))),
          );
          yield* sql`DELETE FROM avalon_push_devices
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessPush")),
          );
          // Their own mailbox goes with them: nothing waiting on it can send, and its keys are
          // deleted once this commits. A new link doesn't bring it back; they connect it again.
          const mailboxes = yield* revokeMailboxes(
            input.orgId,
            input.personId,
            MAILBOX_GONE,
            now,
          ).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessMailbox")),
          );
          if (Option.isSome(chats))
            for (const widgetId of mailboxes.cards)
              yield* chats.value
                .closeReplaced({
                  orgId: input.orgId,
                  widgetId: AvalonWidgetId.make(widgetId),
                  outcome: { title: "Not sent", text: MAILBOX_GONE },
                })
                .pipe(Effect.mapError(sqlError("AvalonPeople.removeAccessMailboxCards")));
          if (mailboxes.connectionIds.length > 0 && Option.isSome(connections))
            yield* sql.afterCommit(connections.value.dropKeys(mailboxes.connectionIds));
          yield* refresh.touch(input.orgId, "people");
          yield* refresh.touch(input.orgId, "leads");
          // Nobody is left to answer what agents asked them; tasks stay theirs, flagged above.
          yield* closeHeldQuestions(
            {
              orgId: input.orgId,
              holder: { personId: input.personId },
              reason: () =>
                `${gone.displayName} was removed from the team; nothing will happen on this.`,
              closedAt: now,
            },
            Option.isSome(chats) ? chats.value : { closeReplaced: () => Effect.void },
          ).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(sqlError("AvalonPeople.removeAccessQuestions")),
          );
          // Before leaving: their own chats with leads are found through their membership.
          const stopped = yield* onPersonRemoved(input).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessTurns")),
          );
          if (stopped.threads.length > 0)
            yield* sql.afterCommit(
              Effect.forEach(
                stopped.threads,
                (threadId) =>
                  identity.endAgentThread({ orgId: input.orgId, threadId }).pipe(Effect.ignore),
                { discard: true },
              ),
            );
          for (const member of yield* repo.listMembersByPerson(input)) {
            if (member.leftAt !== null) continue;
            for (const item of yield* repo.leaveChat({ ...member, leftAt }))
              yield* sql.afterCommit(
                hub.publish({ type: "waiting.updated", orgId: input.orgId, item }),
              );
            const gone = yield* repo.getMember(member);
            if (Option.isSome(gone))
              yield* sql.afterCommit(
                hub.publish({ type: "member.removed", orgId: input.orgId, member: gone.value }),
              );
            // Those who stay hear it as a change by one of them, as `AvalonGroups.removeMember` tells
            // them: their list rereads the chat, and no client takes it for its own exit.
            const stays = (yield* repo.listMembers(member)).find((row) => row.leftAt === null);
            if (stays !== undefined)
              yield* sql.afterCommit(
                hub.publish({
                  type: "member.updated",
                  orgId: input.orgId,
                  chatId: member.chatId,
                  member: stays,
                }),
              );
            yield* afterPersonLeft(input.orgId, member.chatId, leftAt, { stop, presence }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(AvalonChatRepository, repo),
              Effect.provideService(AvalonChatHub, hub),
            );
          }
          // How far each chat they left had got, for `bringBack` to tell whether they missed any.
          if (before === null)
            yield* sql`UPDATE avalon_people SET removed_access_json = json_set(removed_access_json,
                '$.said', (SELECT json_group_object(c.chat_id, c.last_seq) FROM avalon_chats c
                  JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
                  WHERE m.org_id = ${input.orgId} AND m.principal_kind = 'person'
                    AND m.person_id = ${input.personId} AND m.left_at = ${leftAt}))
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonPeople.removeAccessSaid")),
            );
          for (const item of [
            ...(yield* repo.listOpenWaiting(input)),
            ...(yield* repo.listOpenWaitingRelayedBy(input)),
          ])
            if (
              yield* repo.resolveWaiting({ ...item, resolvedAt: leftAt, resolution: "cancelled" })
            ) {
              const closed = yield* repo.getWaiting(item);
              if (Option.isSome(closed))
                yield* sql.afterCommit(
                  hub.publish({ type: "waiting.updated", orgId: input.orgId, item: closed.value }),
                );
            }
          if (Option.isSome(care) && stopped.expired.some((event) => event.heldBy !== null))
            yield* sql.afterCommit(care.value.refresh(input.orgId));
          if (stopped.expired.length > 0 && Option.isSome(presence)) {
            const line = presence.value;
            yield* sql.afterCommit(
              Effect.forEach(
                new Set(stopped.expired.map((row) => row.agentId)),
                (agentId) =>
                  syncQueued(line, input.orgId, agentId).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                  ),
                { discard: true },
              ),
            );
          }
          if (stopped.turns.length > 0 && Option.isSome(stop))
            yield* sql.afterCommit(
              stop.value.abortTurns(
                input.orgId,
                stopped.turns.map((turn) => AvalonWakeupId.make(turn.wakeupId)),
              ),
            );
          return { revoked: true };
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.removeAccess")));
  });
  /** In the change that took their owner-level: the mail asks it left unconfirmable close. */
  const closeStranded = Effect.fn("AvalonPeople.closeStranded")(function* (
    orgId: AvalonOrgId,
    gone: Pick<AvalonPerson, "personId" | "displayName">,
  ) {
    const why = `${gone.displayName} is no longer an owner here, so this needs asking again.`;
    const now = yield* Clock.currentTimeMillis;
    const cards = yield* staleAsksStranded(orgId, gone.personId, why, now).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("AvalonPeople.strandedAsks")),
    );
    if (Option.isNone(chats)) return;
    for (const widgetId of cards)
      yield* chats.value.closeReplaced({
        orgId,
        widgetId: AvalonWidgetId.make(widgetId),
        outcome: { title: "Closed", text: `Closed: ${why}` },
      });
  });
  const setGithubLogin = Effect.fn("AvalonPeople.setGithubLogin")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleSetGithubLoginInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const caller = (yield* identity.resolve(session)).find((p) => p.orgId === input.orgId);
          if (caller === undefined) return yield* missing;
          const current = yield* person(input.orgId, input.personId);
          const own = caller.personId === input.personId;
          // Someone else's GitHub username names who they are on GitHub: an owner's alone.
          const isOwner = yield* level(input.orgId, caller.personId);
          if ((!own || input.confirm === true) && !isOwner) return yield* denied;

          const { githubLogin } = input;
          if (input.confirm === true) {
            const [active] = yield* sql<{ pending: string | null }>`
              SELECT github_login_pending AS pending FROM avalon_people
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND removed_at IS NULL`;
            if (
              active === undefined ||
              githubLogin === null ||
              githubLogin !== (active.pending ?? current.githubLogin)
            )
              return yield* new AvalonChatError({
                reason: "invalid_state",
                message: "The GitHub username changed. Check it before confirming.",
              });
          }
          if (githubLogin !== null) {
            const clashes =
              yield* sql`SELECT person_id FROM avalon_people WHERE org_id = ${input.orgId}
              AND lower(github_login) = lower(${githubLogin}) AND person_id != ${input.personId} ORDER BY person_id`.pipe(
                Effect.mapError(toPersistenceSqlError("AvalonPeople.githubLoginClash")),
              );
            if (clashes.length)
              return yield* new AvalonChatError({
                reason: "not_allowed",
                message: "That GitHub username is already linked to someone.",
              });
          }
          const pending = !isOwner && githubLogin !== null && githubLogin !== current.githubLogin;
          yield* sql`UPDATE avalon_people
            SET github_login = ${pending ? null : githubLogin},
                github_login_pending = ${pending ? githubLogin : null}
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.setGithubLogin")),
          );
          yield* refresh.touch(input.orgId, "people");
          return { ...current, githubLogin: pending ? null : githubLogin };
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.setGithubLogin")));
  });
  const setAccess = Effect.fn("AvalonPeople.setAccess")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleSetAccessInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a sign-out that lands first counts.
          const caller = yield* callerIn(session, input.orgId);
          if (!(yield* level(input.orgId, caller.personId))) return yield* askOwnerForLevel;
          // Removed, it is the level a new link brings back; the row stays a member's meanwhile.
          // `$.from` keeps the level they were removed at, for `bringBack`.
          const kept = yield* sql`UPDATE avalon_people
            SET removed_access_json = json_set(json_insert(removed_access_json, '$.from',
                json_extract(removed_access_json, '$.access')), '$.access', ${input.access})
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
              AND removed_at IS NOT NULL AND removed_access_json IS NOT NULL
            RETURNING person_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.setAccess")),
          );
          if (kept.length > 0) {
            yield* refresh.touch(input.orgId, "people");
            return yield* person(input.orgId, input.personId);
          }
          const was = yield* person(input.orgId, input.personId);
          const before = was.access;
          if (before === input.access || (before === "owner" && input.access === "co_owner"))
            return was;
          if (avalonOwnerLevel(before)) yield* keepOwner(input.orgId, input.personId);
          yield* sql`UPDATE avalon_people SET access = ${input.access}
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND access IS NOT 'owner'`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.setAccess")),
          );
          yield* scopesMoved(input.orgId, "AvalonPeople.setAccessScopes");
          yield* takeRoles(input.orgId, input.personId, caller.personId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(sqlError("AvalonPeople.setAccessRoles")),
          );
          if (input.access === "co_owner")
            yield* Handovers.forget(input.orgId, input.personId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
          if (before === "co_owner" && input.access === "member") {
            yield* closeStranded(input.orgId, was);
            // A member can't invite: what they sent as a co-owner and nobody used goes, from any
            // of their sessions, ended ones too.
            yield* sql`UPDATE avalon_people_invites SET revoked_at = ${yield* Clock.currentTimeMillis}
              WHERE org_id = ${input.orgId} AND made_by_person_id IS NULL
                AND consumed_at IS NULL AND revoked_at IS NULL
                AND made_by_session_id IN (SELECT session_id FROM avalon_session_bindings
                  WHERE org_id = ${input.orgId} AND person_id = ${input.personId})`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonPeople.demoteInvites")),
            );
          }
          // A co-owner talks to every agent in their own chat with it, never in the owner's.
          if (input.access === "co_owner" && Option.isSome(chats)) {
            const leads = yield* sql<{ agentId: AvalonAgentId }>`SELECT l.agent_id AS "agentId"
              FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
              WHERE l.org_id = ${input.orgId} AND a.role = 'lead' AND a.retired_at IS NULL
              ORDER BY l.agent_id`.pipe(
              Effect.mapError(toPersistenceSqlError("AvalonPeople.leads")),
            );
            for (const lead of leads)
              yield* chats.value.createDirect(
                { _tag: "person", orgId: input.orgId, personId: input.personId },
                { orgId: input.orgId, agentId: lead.agentId },
              );
          }
          // Their turns were built at the owner's level; none may finish at it. Any owner-only
          // group this demotion turns shared also advances its shared floor and expires queued
          // owner-only events, while keeping the demoted person's own history start.
          const turns: Array<{ agentId: string; wakeupId: string }> = [];
          if (input.access === "member")
            for (const member of yield* repo.listMembersByPerson(input)) {
              if (member.leftAt !== null) continue;
              const becameShared =
                before === "co_owner" &&
                (yield* advanceSharedFloor(sql, {
                  orgId: input.orgId,
                  chatId: member.chatId,
                  memberId: member.memberId,
                  groupOnly: true,
                  preserveOwnerFloor: true,
                }).pipe(Effect.mapError(toPersistenceSqlError("AvalonPeople.setAccessFloor"))));
              if (becameShared) {
                yield* settleSharedChat({
                  orgId: input.orgId,
                  chatId: member.chatId,
                  personId: input.personId,
                });
                continue;
              }
              turns.push(
                ...(yield* abortChatTurns({
                  orgId: input.orgId,
                  chatId: member.chatId,
                  personId: input.personId,
                }).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.mapError(toPersistenceSqlError("AvalonPeople.setAccessTurns")),
                )),
              );
            }
          // A member writes only to the leads they were let message; after the aborts, so
          // what those turns held is dropped too, not queued again.
          if (before === "co_owner" && input.access === "member") {
            yield* closeUngranted({ repo, hub, presence }, input.orgId, input.personId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            yield* pruneTaskChatsForLostAccess(input.orgId, [input.personId]).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(AvalonChatRepository, repo),
              Effect.provideService(AvalonChatHub, hub),
            );
          }
          if (turns.length > 0 && Option.isSome(stop))
            yield* sql.afterCommit(
              stop.value.abortTurns(
                input.orgId,
                turns.map((turn) => AvalonWakeupId.make(turn.wakeupId)),
              ),
            );
          yield* refresh.touch(input.orgId, "people");
          yield* refresh.touch(input.orgId, "leads");
          return yield* person(input.orgId, input.personId);
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.setAccess")));
  });
  const accessMe = Effect.fn("AvalonPeople.accessMe")(function* (
    session: AuthenticatedSession,
    input: AvalonAccessMeInput,
  ) {
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === input.orgId);
    if (caller === undefined) return yield* missing;
    const access = yield* accessOf(input.orgId, caller.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (access === undefined) return yield* missing;
    const places = yield* placesFor(input.orgId, caller.personId);
    const { refused } = yield* placeRefusals([caller], input.orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonIdentity, identity),
    );
    const publicUrl = yield* publicAddress();
    const all = avalonOwnerLevel(access);
    return {
      personId: caller.personId,
      access,
      places: all
        ? { clients: true, docs: true, money: true }
        : { clients: places.clients, docs: true, money: places.money },
      leads: [],
      refused,
      ...(yield* companyMoney(input.orgId).pipe(
        Effect.map(({ homeCurrency, country, financialYearStartMonth }) => ({
          homeCurrency,
          country,
          financialYearStartMonth,
        })),
        Effect.provideService(SqlClient.SqlClient, sql),
      )),
      ...(yield* companyClosed(input.orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))),
      ...((yield* countryNeeded(input.orgId).pipe(
        Effect.orElseSucceed(() => false),
        Effect.provideService(SqlClient.SqlClient, sql),
      ))
        ? { countryNeeded: true }
        : {}),
      ...(publicUrl === undefined ? {} : { publicUrl }),
      // Sent only when held: absent and empty read alike, and the owner level holds all.
      ...(all ? {} : yield* handoversOf(input.orgId, caller.personId)),
    };
  });
  const handoversOf = Effect.fnUntraced(function* (orgId: AvalonOrgId, personId: AvalonPersonId) {
    const handovers = yield* Handovers.heldBy(orgId, personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    return handovers.length === 0 ? {} : { handovers };
  });
  const setPlaces = Effect.fn("AvalonPeople.setPlaces")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleSetPlacesInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion or removal that lands first counts.
          const caller = yield* callerIn(session, input.orgId);
          if (!(yield* level(input.orgId, caller.personId))) return yield* askOwnerForPlaces;
          if (yield* level(input.orgId, input.personId))
            return yield* new AvalonChatError({
              reason: "invalid_state",
              message: "Owners see every place.",
            });
          const flag = (on: boolean | undefined) => (on === undefined ? null : on ? 1 : 0);
          // Removed, they are the places a new link brings back.
          const kept = yield* sql`UPDATE avalon_people SET removed_access_json = json_set(
                removed_access_json,
                '$.clients', COALESCE(${flag(input.clients)}, json_extract(removed_access_json, '$.clients')),
                '$.money', COALESCE(${flag(input.money)}, json_extract(removed_access_json, '$.money')))
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
              AND removed_at IS NOT NULL AND removed_access_json IS NOT NULL
            RETURNING person_id`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.setPlaces")),
          );
          if (kept.length > 0) {
            yield* refresh.touch(input.orgId, "people");
            return yield* placesFor(input.orgId, input.personId);
          }
          const changed = yield* Handovers.switchPlaces(input.orgId, input.personId, input).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(AvalonChatRepository, repo),
            Effect.provideService(AvalonChatHub, hub),
            Effect.provideService(AvalonRefreshObserver, refresh),
          );
          if (!changed) return yield* missing;
          return yield* placesFor(input.orgId, input.personId);
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.setPlaces")));
  });
  const transferScope = Effect.fn("AvalonPeople.transferScope")(function* (
    session: AuthenticatedSession,
    input: AvalonScopeTransferInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a removal or demotion that lands first counts.
          const caller = yield* callerIn(session, input.orgId);
          // A signed-in person's own request is their tap; no agent's turn reaches this.
          const moved = yield* scopes
            .transferScope(
              input.orgId,
              { _tag: "person", personId: caller.personId, ownTap: true },
              { table: "avalon_chats", entityId: input.chatId, nextScopeId: input.scopeId },
            )
            .pipe(Effect.mapError(sqlError("AvalonPeople.transferScope")));
          // A turn built for the owners alone must not finish in a chat others now read.
          if (moved.widened) {
            const turns = yield* abortChatTurns({
              orgId: input.orgId,
              chatId: input.chatId,
              personId: null,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("AvalonPeople.transferScopeTurns")),
            );
            if (turns.length > 0 && Option.isSome(stop))
              yield* sql.afterCommit(
                stop.value.abortTurns(
                  input.orgId,
                  turns.map((turn) => AvalonWakeupId.make(turn.wakeupId)),
                ),
              );
          }
          return moved;
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.transferScope")));
  });
  const profileRows = Effect.fn("AvalonPeople.profileRows")(
    function* (orgId: AvalonOrgId, personId?: AvalonPersonId) {
      const rows = yield* sql<Parameters<typeof decodeProfile>[0]>`SELECT person_id AS "personId",
        display_name AS "displayName", handle, avatar_attachment_id AS "pictureId",
        role_tags_json AS "roleTags", skills, time_zone AS "timeZone", work_hours_json AS "workHours",
        talk_style AS "talkStyle", quiet_hours_json AS "quietHours", away_until AS away,
        away_from AS "awayFrom", removed_at IS NOT NULL AS removed
      FROM avalon_people WHERE org_id = ${orgId}
        ${personId === undefined ? sql`` : sql`AND person_id = ${personId}`}
      ORDER BY display_name, person_id`;
      const now = yield* Clock.currentTimeMillis;
      const company = rows.some((row) => row.away !== null)
        ? yield* ownerZone(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))
        : "UTC";
      return rows.map((row) => decodeProfile(row, company, now));
    },
    Effect.mapError(toPersistenceSqlError("AvalonPeople.profiles")),
  );
  /** Everyone in the org, as they describe themselves. Any person of the org reads it. */
  const profiles = Effect.fn("AvalonPeople.profiles")(function* (
    session: AuthenticatedSession,
    orgId: AvalonOrgId,
  ) {
    const people = yield* identity.resolve(session);
    const reader = people.find((p) => p.orgId === orgId);
    if (reader === undefined) return yield* missing;
    const rows = yield* profileRows(orgId);
    const ownerLevelReader = yield* level(orgId, reader.personId);
    const peopleManager = ownerLevelReader || (yield* holdsPeople(orgId, reader.personId));
    const [settings] = yield* sql<{ hours: string }>`SELECT quiet_hours_json AS hours
      FROM avalon_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.quietHours")),
    );
    const quietHours = Option.getOrElse(decodeQuiet(settings?.hours), () => ({
      ...AVALON_NO_QUIET_HOURS,
    }));
    // Whose profile the reader may change: the same check `updateProfile` runs.
    const editable = new Set<string>();
    for (const row of rows)
      if (
        ownerLevelReader ||
        reader.personId === row.personId ||
        (peopleManager &&
          (yield* targetAllowed(reader, orgId, row.personId).pipe(Effect.isSuccess)))
      )
        editable.add(row.personId);
    const logins = yield* sql<{
      personId: string;
      login: string | null;
      pending: string | null;
      settleAfter: number | null;
      opensIn: string | null;
    }>`
      SELECT person_id AS "personId", github_login AS login, github_login_pending AS pending,
        chats_settle_after_hours AS "settleAfter", chat_opens_in AS "opensIn" FROM avalon_people
      WHERE org_id = ${orgId} ORDER BY person_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonPeople.githubLogins")),
    );
    const login = new Map(logins.map((row) => [row.personId, row]));
    const withEdit = <A extends { readonly personId: string }>(profile: A) => {
      const own = login.get(profile.personId);
      const isReader = reader.personId === profile.personId;
      const canEdit = editable.has(profile.personId);
      return {
        ...profile,
        canEdit,
        ...(canEdit
          ? {
              githubLogin: own?.pending ?? own?.login ?? null,
              ...(own?.pending == null ? {} : { githubLoginPending: true as const }),
            }
          : {}),
        // Only they set these, so only they read them.
        ...(isReader && own?.settleAfter != null
          ? { chatsSettleAfterHours: decodeSettleAfter(own.settleAfter) }
          : {}),
        ...(isReader && own?.opensIn != null ? { chatOpensIn: decodeOpensIn(own.opensIn) } : {}),
      };
    };
    if (!ownerLevelReader)
      return {
        profiles: rows.map(withEdit),
        ownerPersonId: identity.owner.personId,
        quietHours,
      };
    // The Team list's open and late counts: owner-level, as people_read's load is.
    const load = yield* loads(orgId, yield* Clock.currentTimeMillis).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(sqlError("AvalonPeople.load")),
    );
    return {
      profiles: rows.map((profile) => {
        const { open, late } = load(profile.personId);
        return { ...withEdit(profile), load: { open, late } };
      }),
      ownerPersonId: identity.owner.personId,
      quietHours,
    };
  });
  /**
   * People change their own profile. Owners can also edit other profiles. A new
   * picture is claimed from the caller's uploads before the write, and the old one is removed
   * after it commits.
   */
  const updateProfile = Effect.fn("AvalonPeople.updateProfile")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleUpdateProfileInput,
  ) {
    const people = yield* identity.resolve(session);
    const caller = people.find((p) => p.orgId === input.orgId);
    if (caller === undefined) return yield* missing;
    // Anyone edits their own; owners edit anyone's; `people` holders edit teammates'.
    if (caller.personId !== input.personId)
      yield* targetAllowed(yield* managesPeople(session, input.orgId), input.orgId, input.personId);
    if (caller.personId !== input.personId && input.talkStyle !== undefined)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only they can say how they like to be spoken to.",
      });
    if (caller.personId !== input.personId && input.quietHours !== undefined)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only they can set their quiet hours.",
      });
    if (caller.personId !== input.personId && input.chatsSettleAfterHours !== undefined)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only they can choose when their read chats settle.",
      });
    if (caller.personId !== input.personId && input.chatOpensIn !== undefined)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only they can choose where what they open from a chat shows.",
      });
    if (input.awayFrom != null && !(input.awayUntil != null && input.awayFrom < input.awayUntil))
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "The last day away can't be before the first.",
      });
    const picture = input.picture;
    if (picture != null && picture.type !== "image")
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "A picture is an image.",
      });
    const claimed =
      picture == null
        ? undefined
        : Option.isNone(store)
          ? yield* new AvalonChatError({
              reason: "unavailable",
              message: "Pictures can't be saved.",
            })
          : yield* store.value.claim([picture], sessionUploadOwner(session));
    const pictureId =
      picture === undefined ? undefined : picture === null ? null : claimed?.attachments[0]?.id;
    if (picture != null && pictureId === undefined)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "The picture didn't upload.",
      });
    const written = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          if (caller.personId !== input.personId)
            yield* targetAllowed(
              yield* managesPeople(session, input.orgId),
              input.orgId,
              input.personId,
            );
          const [before] = yield* sql<{
            pictureId: string | null;
            away: string | null;
            awayFrom: string | null;
          }>`
            SELECT avatar_attachment_id AS "pictureId", away_until AS away,
              away_from AS "awayFrom" FROM avalon_people
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.updateProfile")),
          );
          if (before === undefined) return yield* missing;
          const now = (yield* DateTime.now).epochMilliseconds;
          const set = [
            ...(yield* profileSets(input, now).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            )),
            ...(pictureId === undefined ? [] : [sql`avatar_attachment_id = ${pictureId}`]),
          ];
          yield* reholdAfter(
            input.orgId,
            input.personId,
            sql`UPDATE avalon_people SET ${sql.csv(set)}
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`,
          ).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("AvalonPeople.updateProfile")),
          );
          if (input.awayUntil !== undefined)
            yield* leaveForOwner({
              orgId: input.orgId,
              personId: input.personId,
              by: caller.personId,
              before,
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
          yield* refresh.touch(input.orgId, "people");
          const [row] = yield* profileRows(input.orgId, input.personId);
          if (row === undefined) return yield* missing;
          const [own] =
            caller.personId === input.personId
              ? yield* sql<{
                  settleAfter: number | null;
                  opensIn: string | null;
                }>`SELECT chats_settle_after_hours AS "settleAfter",
                    chat_opens_in AS "opensIn"
                  FROM avalon_people
                  WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
                  Effect.mapError(toPersistenceSqlError("AvalonPeople.updateProfile")),
                )
              : [];
          const profile = {
            ...row,
            ...(own?.settleAfter == null
              ? {}
              : { chatsSettleAfterHours: decodeSettleAfter(own.settleAfter) }),
            ...(own?.opensIn == null ? {} : { chatOpensIn: decodeOpensIn(own.opensIn) }),
          };
          return { profile, replaced: pictureId === undefined ? null : before.pictureId };
        }),
      )
      .pipe(
        Effect.mapError(sqlError("AvalonPeople.updateProfile")),
        Effect.tapError(() =>
          claimed === undefined || Option.isNone(store)
            ? Effect.void
            : store.value.release(claimed),
        ),
      );
    if (written.replaced !== null && written.replaced !== pictureId && Option.isSome(store))
      yield* store.value.remove([written.replaced]);
    if (claimed !== undefined && Option.isSome(store) && picture != null)
      yield* store.value.discardPending([picture]);
    return written.profile;
  });
  const setOwnerName = Effect.fn("AvalonPeople.setOwnerName")(function* (
    session: AuthenticatedSession,
    input: AvalonPeopleSetOwnerNameInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const caller = yield* owner(session, input.orgId);
          yield* sql`UPDATE avalon_people SET display_name = ${input.displayName}
            WHERE org_id = ${input.orgId} AND person_id = ${caller.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonPeople.setOwnerName")),
          );
          yield* refresh.touch(input.orgId, "people");
          return yield* person(input.orgId, caller.personId);
        }),
      )
      .pipe(Effect.mapError(sqlError("AvalonPeople.setOwnerName")));
  });
  return AvalonPeople.of({
    setAccess,
    setPlaces,
    transferScope,
    accessMe,
    profiles,
    updateProfile,
    listInvites,
    revokeInvite,
    createInvite,
    accept,
    lookAtInvite,
    list,
    listDevices,
    revokeDevice,
    letDeviceBackIn,
    linkDevice,
    removeAccess,
    setGithubLogin,
    setOwnerName,
  });
});
export const layer = Layer.effect(AvalonPeople, make);
