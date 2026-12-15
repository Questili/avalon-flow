// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and constant-time invite verification.
import * as NodeCrypto from "node:crypto";
import {
  AuthAccessWriteScope,
  AuthKinChatScope,
  AuthStandardClientScopes,
  KIN_DEVICE_LINKED_NOTICE,
  KIN_DEVICE_LINK_TTL_MINUTES,
  KIN_INVITE_DEFAULT_TTL_HOURS,
  KinChatError,
  KinChatId,
  KinInviteId,
  KinMemberId,
  KinMessageId,
  KIN_TEXT_LOCALE,
  KIN_TEAM_ROOM_TEAM_ID,
  formatKinWhen,
  kinDeviceLinkedOwnerNotice,
  kinDeviceRemovedNotice,
  KinPerson,
  KinPersonId,
  KinWakeupId,
  KinWidgetId,
  type KinAgentId,
  type KinOrgId,
  type KinPeopleCreateInviteInput,
  type KinPeopleCreateInviteResult,
  type KinInviteAcceptRequest,
  type KinInviteAcceptResult,
  type KinPeopleListInvitesResult,
  type KinPeopleListResult,
  type KinPeopleRevokeInviteInput,
  type KinPeopleListDevicesInput,
  type KinPeopleListDevicesResult,
  type KinPeopleRevokeDeviceInput,
  type KinPeopleLetDeviceBackInInput,
  type KinPeopleLinkDeviceInput,
  type KinPeopleLinkDeviceResult,
  type KinPeopleRemoveAccessInput,
  type KinPeopleSetGithubLoginInput,
  type KinPeopleSetAccessInput,
  type KinPeopleSetPlacesInput,
  type KinScopeTransferInput,
  type KinScopeTransferResult,
  KinPersonPlaceSwitches,
  type KinPersonPlaces,
  type KinAccessMeInput,
  type KinAccessMeResult,
  type KinPeopleUpdateProfileInput,
  KinChatsSettleAfterHours,
  KinChatOpensIn,
  KinPersonProfile,
  KinPersonQuietHours,
  type KinPeopleSetOwnerNameInput,
  type AuthSessionId,
  KinRoleTags,
} from "@t3tools/contracts";
import { kinShownClientLabel } from "@t3tools/shared/kinProduct";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { EnvironmentAuth, type AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import {
  deviceBlockState,
  keptOutSince,
  letBackIn,
  proofKeyRevoked,
} from "../auth/ProofKeySessions.ts";
import {
  KIN_HOST_SUBJECT,
  KIN_MEMBER_SESSION_TTL,
  KIN_MEMBER_SUBJECT,
} from "../auth/sessionHooks.ts";
import { sessionUploadOwner } from "../../assets/AttachmentUpload.ts";
import { iso } from "../dayText.ts";
import { KinAttachmentStore } from "../chat/KinAttachmentStore.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinGroups } from "../chat/KinGroups.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { toPersistenceSqlError, PersistenceSqlError } from "../../persistence/Errors.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { afterPersonLeft } from "../chat/groupOwner.ts";
import { publicAddress } from "../publicAddress.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { abortChatTurns } from "../lead/Audience.ts";
import { closeUngranted } from "../lead/directClose.ts";
import { signedInPeople } from "./signedIn.ts";
import { KinHostCare } from "../host/KinHostCare.ts";
import {
  finishPersonJoin,
  freezeMovedCard,
  onPersonJoined,
  onPersonRemoved,
  settleCards,
} from "../lead/ChatSharing.ts";
import { advanceSharedFloor, recordJoin } from "../chat/sharing.ts";
import { KinStop } from "../lead/KinStop.ts";
import { KinPresence, syncQueued } from "../reply/KinPresence.ts";
import { KinPushSender } from "../push/KinPushSender.ts";
import { KinRecords, type Writer } from "../work/KinRecords.ts";
import { placeRefusals } from "../work/ownerWork.ts";
import { KIN_OWNER_LEVEL, placesOf, viewerOfPeople } from "../work/teamView.ts";
import { shellFor } from "../shell/listSections.ts";
import {
  accessOf,
  accessSql,
  isOwnerHimself,
  isOwnerLevelSql,
  mayActAsOwner,
  ownerLevel,
} from "./KinAccess.ts";
import { KIN_DEFAULT_QUIET_HOURS, stillAway, storedWorkHours } from "../triggers/quietHours.ts";
import { profileSets } from "./profileFields.ts";
import { reholdAfter, validZone } from "../triggers/quietHold.ts";
import { companyMoney, companyName, countryNeeded } from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import { closeHeldQuestions } from "../questions/openQuestions.ts";
import { TEAM_ROOM_MUTED } from "../team/teamRoom.ts";
import { live as liveKey } from "../tasksKey/TasksKeys.ts";
import { staleAsksStranded } from "../connections/strandedAsks.ts";
import { liveScopes } from "../access/liveScopes.ts";
import { leaverBack, leaverCards, leaverChatOwn } from "./leaver.ts";
import { activeSharedWorkflows, tellOwnersOrphaned } from "../spaces/programs/message.ts";
import { pruneTaskChatsForLostAccess } from "../work/taskDiscuss.ts";
import * as Handovers from "./KinHandovers.ts";
import { personConnections, revokeMailboxes } from "../connections/ConnectionRows.ts";
import { KinConnections, MAILBOX_GONE } from "../connections/ConnectionsService.ts";

const isKinError = Schema.is(KinChatError);
const isSqlError = Schema.is(PersistenceSqlError);
const decodeScopes = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const sqlError = (operation: string) => (e: unknown) =>
  isKinError(e) || isSqlError(e) ? e : toPersistenceSqlError(operation)(e);
type Failure = KinChatError | PersistenceSqlError;
const missing = new KinChatError({ reason: "not_found", message: "Avalon Flow record not found." });
const denied = new KinChatError({
  reason: "not_allowed",
  message: "This action requires the owner or a co-owner.",
});
const ownerOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only the owner changes who is a co-owner.",
});
const askOwnerForOwner = new KinChatError({
  reason: "not_allowed",
  message: "Ask an owner to make changes to an owner.",
});
const askOwnerForSees = new KinChatError({
  reason: "not_allowed",
  message: "Ask an owner to choose what a new teammate can see.",
});
const askOwnerForLevel = new KinChatError({
  reason: "not_allowed",
  message: "Ask an owner to change who is an owner.",
});
const askOwnerForPlaces = new KinChatError({
  reason: "not_allowed",
  message: "Ask an owner to change what a teammate can see.",
});
const askOwnerForOwnGithub = new KinChatError({
  reason: "not_allowed",
  message: "Ask an owner to confirm your GitHub username.",
});
const askOwnerForSelfRemove = new KinChatError({
  reason: "not_allowed",
  message: "Ask an owner to remove your access.",
});
const placesOnTheirPage = new KinChatError({
  reason: "invalid_state",
  message: "They are on the team already: switch what they see on their page in Team.",
});
const otherPlaces = new KinChatError({
  reason: "not_allowed",
  message:
    "This invite was made with other places. Cancel it in Team and make a new one to change them.",
});
const KIN_NEW_TEAMMATE_SEES = { clients: true, docs: true, money: false };
/** One spelling, so a retry with the same places matches what the first invite stored. */
const seesJson = (sees: KinPersonPlaceSwitches) =>
  JSON.stringify({ clients: sees.clients, docs: sees.docs, money: sees.money });
// Strict: anything but the three switches is not a choice anyone made.
const decodeSees = Schema.decodeUnknownOption(Schema.fromJsonString(KinPersonPlaceSwitches), {
  onExcessProperty: "error",
});
const hash = (secret: string) => NodeCrypto.createHash("sha256").update(secret).digest();
const decodePersonRow = Schema.decodeUnknownSync(KinPerson);
const decodePerson = (row: Record<string, unknown>) => decodePersonRow(row);
const decodeProfileRow = Schema.decodeUnknownSync(KinPersonProfile);
const decodeSettleAfter = Schema.decodeUnknownSync(KinChatsSettleAfterHours);
const decodeOpensIn = Schema.decodeUnknownSync(KinChatOpensIn);
const decodeQuiet = Schema.decodeUnknownOption(Schema.fromJsonString(KinPersonQuietHours));
const decodeRoleTags = Schema.decodeUnknownOption(Schema.fromJsonString(KinRoleTags));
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
    readonly removed: number;
  },
  awayNow: (day: string, timeZone: string | null) => boolean,
) => {
  // An unset field stays off the wire, so the Team list's answer doesn't grow for nothing.
  const { talkStyle, quietHours, away, removed, ...rest } = row;
  return decodeProfileRow({
    ...rest,
    ...(removed === 1 ? { removed: true } : {}),
    ...(away !== null && awayNow(away, row.timeZone) ? { awayUntil: away } : {}),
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

export class KinPeople extends Context.Service<
  KinPeople,
  {
    readonly createInvite: (
      session: AuthenticatedSession,
      input: KinPeopleCreateInviteInput,
    ) => Effect.Effect<KinPeopleCreateInviteResult, Failure>;
    readonly listInvites: (
      session: AuthenticatedSession,
      orgId: KinOrgId,
    ) => Effect.Effect<KinPeopleListInvitesResult, Failure>;
    readonly revokeInvite: (
      session: AuthenticatedSession,
      input: KinPeopleRevokeInviteInput,
    ) => Effect.Effect<{ revoked: boolean }, Failure>;
    readonly accept: (
      input: KinInviteAcceptRequest,
    ) => Effect.Effect<KinInviteAcceptResult, Failure>;
    readonly list: (
      session: AuthenticatedSession,
      orgId: KinOrgId,
    ) => Effect.Effect<
      {
        people: ReadonlyArray<KinPerson>;
        joined: ReadonlyArray<KinPersonId>;
        apart?: ReadonlyArray<KinPersonId>;
        /** Owner level only: a member reads names. */
        places?: ReadonlyArray<KinPersonPlaces>;
        removed?: KinPeopleListResult["removed"];
      },
      Failure
    >;
    readonly listDevices: (
      session: AuthenticatedSession,
      input: KinPeopleListDevicesInput,
    ) => Effect.Effect<KinPeopleListDevicesResult, Failure>;
    readonly revokeDevice: (
      session: AuthenticatedSession,
      input: KinPeopleRevokeDeviceInput,
    ) => Effect.Effect<{ revoked: boolean }, Failure>;
    /** Lets a device signed out on purpose pair again; it signs nothing in. */
    readonly letDeviceBackIn: (
      session: AuthenticatedSession,
      input: KinPeopleLetDeviceBackInInput,
    ) => Effect.Effect<{ letBackIn: boolean }, Failure>;
    /** A link for one more of the caller's own devices. */
    readonly linkDevice: (
      session: AuthenticatedSession,
      input: KinPeopleLinkDeviceInput,
    ) => Effect.Effect<KinPeopleLinkDeviceResult, Failure>;
    readonly removeAccess: (
      session: AuthenticatedSession,
      input: KinPeopleRemoveAccessInput,
    ) => Effect.Effect<{ revoked: boolean }, Failure>;
    readonly setGithubLogin: (
      session: AuthenticatedSession,
      input: KinPeopleSetGithubLoginInput,
    ) => Effect.Effect<KinPerson, Failure>;
    /** The owner alone: makes someone a co-owner or a member; demoting stops their running turns. */
    readonly setAccess: (
      session: AuthenticatedSession,
      input: KinPeopleSetAccessInput,
    ) => Effect.Effect<KinPerson, Failure>;
    /** The owner or a co-owner switches the places a member sees beyond Tasks. */
    readonly setPlaces: (
      session: AuthenticatedSession,
      input: KinPeopleSetPlacesInput,
    ) => Effect.Effect<KinPersonPlaces, Failure>;
    /**
     * A person moves a chat to another scope with their own tap (`KinScopes.transferScope`): only
     * who runs its scope, only to a scope they are in themselves, never to one person alone.
     */
    readonly transferScope: (
      session: AuthenticatedSession,
      input: KinScopeTransferInput,
    ) => Effect.Effect<KinScopeTransferResult, Failure>;
    readonly accessMe: (
      session: AuthenticatedSession,
      input: KinAccessMeInput,
    ) => Effect.Effect<KinAccessMeResult, Failure>;
    readonly profiles: (
      session: AuthenticatedSession,
      orgId: KinOrgId,
    ) => Effect.Effect<
      { profiles: ReadonlyArray<KinPersonProfile>; ownerPersonId: KinPersonId },
      Failure
    >;
    readonly updateProfile: (
      session: AuthenticatedSession,
      input: KinPeopleUpdateProfileInput,
    ) => Effect.Effect<KinPersonProfile, Failure>;
    /** The owner's own name: what agents call them and teammates see. */
    readonly setOwnerName: (
      session: AuthenticatedSession,
      input: KinPeopleSetOwnerNameInput,
    ) => Effect.Effect<KinPerson, Failure>;
  }
>()("t3/kin/people/KinPeople") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* KinIdentity;
  const sessions = yield* SessionStore;
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const repo = yield* KinChatRepository;
  const hub = yield* KinChatHub;
  const refresh = yield* KinRefreshObserver;
  const presence = yield* Effect.serviceOption(KinPresence);
  const care = yield* Effect.serviceOption(KinHostCare);
  const stop = yield* Effect.serviceOption(KinStop);
  const store = yield* Effect.serviceOption(KinAttachmentStore);
  const chats = yield* Effect.serviceOption(KinChatService);
  const groups = yield* Effect.serviceOption(KinGroups);
  const records = yield* Effect.serviceOption(KinRecords);
  const push = yield* Effect.serviceOption(KinPushSender);
  // Kin's clock, as chat writes use it: when they leave sits on the same clock as what was said.
  const instanceClock = yield* Clock.Clock;
  const connections = yield* Effect.serviceOption(KinConnections);
  const scopes = liveScopes(sql);
  /**
   * Who is in which scope follows the people, inside the write that changed them: nothing reads
   * a level, a place or an access the write has already taken away.
   */
  const scopesMoved = (orgId: KinOrgId, operation: string) =>
    scopes.syncMemberships(orgId).pipe(Effect.mapError(toPersistenceSqlError(operation)));
  /** Work's live streams re-read what this person may see once the change commits. */
  const viewMoved = (orgId: KinOrgId, personId: KinPersonId) =>
    Option.isSome(records) ? records.value.peopleMoved(orgId, [personId]) : Effect.void;
  const level = (orgId: KinOrgId, personId: KinPersonId) =>
    ownerLevel(orgId, personId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const holdsPeople = (orgId: KinOrgId, personId: KinPersonId) =>
    Handovers.holds(orgId, personId, "people").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  /** The caller, when owner-level here: the owner or a co-owner runs Team. */
  const owner = Effect.fn("KinPeople.requireOwnerLevel")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined || !(yield* level(orgId, caller.personId))) return yield* denied;
    return caller;
  });
  /** The caller, when owner-level or handed `people`. */
  const managesPeople = Effect.fn("KinPeople.managesPeople")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined || !(yield* holdsPeople(orgId, caller.personId))) return yield* denied;
    return caller;
  });
  /** Who is asking in this org. */
  const callerIn = Effect.fn("KinPeople.callerIn")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined) return yield* denied;
    return caller;
  });
  /** A person sees and removes their own devices; teammates' are owner level or `people`. */
  const deviceViewer = Effect.fn("KinPeople.deviceViewer")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    const caller = yield* callerIn(session, orgId);
    if (
      isOwnerHimself(identity.owner, caller.personId) &&
      !session.scopes.includes(AuthAccessWriteScope)
    )
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "This session cannot manage devices as the owner.",
      });
    if (caller.personId === personId) return caller;
    const manager = yield* managesPeople(session, orgId);
    yield* mayActOn(manager, orgId, personId);
    return manager;
  });
  /** A `people` holder acts on teammates only; a co-owner on teammates and themself; owners on owners. */
  const mayActOn = Effect.fn("KinPeople.mayActOn")(function* (
    caller: { readonly personId: KinPersonId },
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    const callerOwner = yield* level(orgId, caller.personId);
    if (isOwnerHimself(identity.owner, personId))
      return yield* callerOwner ? denied : askOwnerForOwner;
    if (isOwnerHimself(identity.owner, caller.personId) || caller.personId === personId) return;
    if ((yield* level(orgId, personId)) || (yield* keptLevel(orgId, personId)))
      return yield* callerOwner ? ownerOnly : askOwnerForOwner;
  });
  /** Removed, whether a new link would bring them back owner-level: then it is the owner's call. */
  const keptLevel = Effect.fn("KinPeople.keptLevel")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    const [row] = yield* sql<{ kept: string | null }>`SELECT
        json_extract(removed_access_json, '$.access') AS kept
      FROM kin_people WHERE org_id = ${orgId} AND person_id = ${personId}
        AND removed_at IS NOT NULL`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.keptLevel")),
    );
    return row?.kept === "co_owner";
  });
  const person = Effect.fn("KinPeople.person")(function* (orgId: KinOrgId, personId: KinPersonId) {
    const rows =
      yield* sql`SELECT person_id AS "personId", org_id AS "orgId", handle, display_name AS "displayName",
      github_login AS "githubLogin", ${sql.literal(accessSql("kin_people"))} AS access, created_at AS "createdAt" FROM kin_people
      WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY person_id`.pipe(
        Effect.mapError(toPersistenceSqlError("KinPeople.person")),
      );
    if (!rows[0]) return yield* missing;
    return decodePerson(rows[0]);
  });
  const uniqueHandle = Effect.fn("KinPeople.uniqueHandle")(function* (
    orgId: KinOrgId,
    base: string,
    now: number,
  ) {
    const rows = yield* sql<{
      handle: string;
    }>`SELECT handle FROM kin_people WHERE org_id = ${orgId}
      UNION SELECT handle FROM kin_people_invites WHERE org_id = ${orgId}
      AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} ORDER BY handle`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.uniqueHandle")),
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
  const notRemoved = Effect.fn("KinPeople.notRemoved")(function* (
    orgId: KinOrgId,
    displayName: string,
    handle: string,
  ) {
    const [match] = yield* sql<{ displayName: string; removedAt: number }>`SELECT
        display_name AS "displayName", removed_at AS "removedAt" FROM kin_people
      WHERE org_id = ${orgId} AND removed_at IS NOT NULL
        AND (lower(trim(display_name)) = ${displayName.trim().toLowerCase()}
          OR lower(handle) = ${handle.toLowerCase()})
      ORDER BY removed_at DESC, person_id LIMIT 1`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.notRemoved")),
    );
    if (match === undefined) return;
    const zone = yield* ownerZone(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("KinPeople.notRemoved")),
    );
    const day = formatKinWhen(match.removedAt, "date", { zone, locale: KIN_TEXT_LOCALE });
    return yield* new KinChatError({
      reason: "conflict",
      message: `Bring back ${match.displayName} (removed ${day})? They were on the team before: make a new link for them from their row in Team, and they get back what they had.`,
    });
  });
  const createInvite = Effect.fn("KinPeople.createInvite")(function* (
    session: AuthenticatedSession,
    input: KinPeopleCreateInviteInput,
  ) {
    yield* managesPeople(session, input.orgId);
    const company = yield* companyName(input.orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("KinPeople.createInvite")),
    );
    const secret = NodeCrypto.randomBytes(32).toString("base64url");
    let inviteId = KinInviteId.make(NodeCrypto.randomUUID());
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
    const madeBy = session.subject === KIN_HOST_SUBJECT ? null : session.sessionId;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          now = (yield* DateTime.now).epochMilliseconds;
          const ttlHours = input.ttlHours ?? KIN_INVITE_DEFAULT_TTL_HOURS;
          expiresAt = now + Math.min(ttlHours, KIN_INVITE_DEFAULT_TTL_HOURS) * 3600000;
          // Who may invite, and for whom, is read here, so a demotion or take-back that lands first counts.
          // Choosing what a new teammate sees stays owner-level, as `setPlaces` is.
          const caller = yield* managesPeople(session, input.orgId);
          if (sees !== null && !(yield* level(input.orgId, caller.personId)))
            return yield* askOwnerForSees;
          // Link additional devices from Your devices; a fresh invite for a co-owner is the owner's.
          if (input.personId === caller.personId)
            return yield* new KinChatError({
              reason: "not_allowed",
              message: "Link your own devices from Your devices.",
            });
          if (input.personId !== undefined) yield* mayActOn(caller, input.orgId, input.personId);
          if (sees !== null && input.personId !== undefined) return yield* placesOnTheirPage;
          if (input.personId) yield* person(input.orgId, input.personId);
          else if (input.newPerson === true) {
            // A retry while the first link is unopened is the same new person, with a fresh secret.
            const [earlier] = yield* sql<{
              inviteId: KinInviteId;
              handle: string;
              sees: string | null;
            }>`SELECT invite_id AS "inviteId", handle, sees_json AS sees FROM kin_people_invites
              WHERE org_id = ${input.orgId} AND person_id IS NULL AND consumed_at IS NULL
                AND revoked_at IS NULL AND expires_at > ${now}
                AND lower(trim(display_name)) = ${input.displayName.trim().toLowerCase()}
              ORDER BY created_at DESC, invite_id LIMIT 1`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.createInvite")),
            );
            if (earlier !== undefined) {
              if (earlier.sees !== sees) return yield* otherPlaces;
              inviteId = earlier.inviteId;
              handle = earlier.handle;
              // A fresh secret is this caller's say-so for the places too.
              yield* sql`UPDATE kin_people_invites SET secret_hash = ${hash(secret).toString("hex")},
                expires_at = ${expiresAt}, sees_by_person_id = ${sees === null ? null : caller.personId},
                made_by_session_id = ${madeBy}
                WHERE org_id = ${input.orgId} AND invite_id = ${inviteId}`.pipe(
                Effect.mapError(toPersistenceSqlError("KinPeople.createInvite")),
              );
              yield* refresh.touch(input.orgId, "people");
              return;
            }
            handle = yield* uniqueHandle(input.orgId, handle, now);
          } else {
            yield* notRemoved(input.orgId, input.displayName, handle);
            handle = yield* uniqueHandle(input.orgId, handle, now);
          }
          yield* sql`INSERT INTO kin_people_invites (invite_id, org_id, person_id, display_name, handle, secret_hash, created_at, expires_at, sees_json, sees_by_person_id, made_by_session_id)
        VALUES (${inviteId}, ${input.orgId}, ${input.personId ?? null}, ${input.displayName}, ${handle},
          ${hash(secret).toString("hex")}, ${now}, ${expiresAt}, ${sees}, ${sees === null ? null : caller.personId}, ${madeBy})`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.createInvite")),
          );
          yield* refresh.touch(input.orgId, "people");
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.createInvite")));
    return {
      inviteId,
      companyName: company,
      secret: `${input.orgId}.${inviteId}.${secret}`,
      displayName: input.displayName,
      handle,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAt)),
    };
  });
  const settleSharedChat = Effect.fn("KinPeople.settleSharedChat")(function* (input: {
    readonly orgId: KinOrgId;
    readonly chatId: string;
    readonly personId: KinPersonId;
  }) {
    const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
    const withChat = <A, E>(
      effect: Effect.Effect<A, E, SqlClient.SqlClient | KinChatRepository | KinChatHub>,
    ) =>
      effect.pipe(
        provideSql,
        Effect.provideService(KinChatRepository, repo),
        Effect.provideService(KinChatHub, hub),
      );
    const joined = yield* onPersonJoined(input).pipe(
      provideSql,
      Effect.mapError(toPersistenceSqlError("KinPeople.gainedChat")),
    );
    yield* withChat(settleCards(input)).pipe(
      Effect.catchTags({
        SqlError: (cause) => Effect.fail(toPersistenceSqlError("KinPeople.gainedChatCards")(cause)),
      }),
    );
    for (const task of joined.moved)
      yield* withChat(freezeMovedCard({ ...input, ...task })).pipe(
        Effect.catchTags({
          SqlError: (cause) =>
            Effect.fail(toPersistenceSqlError("KinPeople.gainedChatTask")(cause)),
        }),
      );
    yield* finishPersonJoin(input, joined, {
      identity,
      repo,
      hub,
      ...(Option.isSome(stop) ? { stop: stop.value } : {}),
      ...(Option.isSome(presence) ? { presence: presence.value } : {}),
    }).pipe(provideSql, Effect.mapError(sqlError("KinPeople.gainedChatNotice")));
  });
  const gainedChat = Effect.fn("KinPeople.gainedChat")(function* (
    input: {
      readonly orgId: KinOrgId;
      readonly chatId: string;
      readonly memberId: string;
      readonly personId: KinPersonId;
    },
    preserveHistory: boolean,
  ) {
    yield* recordJoin(sql, {
      ...input,
      ...(preserveHistory ? { preserveHistory: true as const } : {}),
    }).pipe(Effect.mapError(toPersistenceSqlError("KinPeople.gainedChat")));
    yield* settleSharedChat(input);
  });
  /**
   * The same person let back in: the level, places, leads and chats their access was removed
   * from come back as they were, history included, and their tasks note who let them back.
   */
  const bringBack = Effect.fn("KinPeople.bringBack")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    const [gone] = yield* sql<{
      removedAt: number | null;
      was: string | null;
      kept: string | null;
    }>`SELECT removed_at AS "removedAt",
        COALESCE(json_extract(removed_access_json, '$.from'),
          json_extract(removed_access_json, '$.access')) AS was,
        json_extract(removed_access_json, '$.access') AS kept
      FROM kin_people WHERE org_id = ${orgId} AND person_id = ${personId}`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.back")),
    );
    yield* sql`UPDATE kin_people
      SET access = COALESCE(json_extract(removed_access_json, '$.access'), access),
        sees_clients = COALESCE(json_extract(removed_access_json, '$.clients'), sees_clients),
        sees_money = COALESCE(json_extract(removed_access_json, '$.money'), sees_money),
        removed_access_json = NULL, removed_at = NULL
      WHERE org_id = ${orgId} AND person_id = ${personId}`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.back")),
    );
    yield* scopesMoved(orgId, "KinPeople.backScopes");
    const removedAt = gone?.removedAt ?? null;
    if (removedAt === null) return;
    // Removal stamps each with the same instant, so this undoes that removal and nothing older.
    const restored = yield* sql<{ chatId: string; memberId: string }>`
      UPDATE kin_chat_members SET left_at = NULL
      WHERE org_id = ${orgId} AND principal_kind = 'person' AND person_id = ${personId}
        AND left_at = ${DateTime.formatIso(DateTime.makeUnsafe(removedAt))}
      RETURNING chat_id AS "chatId", member_id AS "memberId"`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.backChats")),
    );
    for (const membership of restored.toSorted((a, b) => a.chatId.localeCompare(b.chatId)))
      yield* gainedChat({ orgId, personId, ...membership }, true);
    // Made a member while removed: back as one, exactly as `setAccess` would have made them.
    if (gone?.was === "co_owner" && gone.kept === "member")
      yield* closeUngranted({ repo, hub, presence }, orgId, personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    yield* viewMoved(orgId, personId);
    yield* refresh.touch(orgId, "leads");
    // A co-owner talks to every agent in their own chat with it, as `setAccess` opens them.
    if (Option.isSome(chats) && (yield* level(orgId, personId))) {
      const leads = yield* sql<{ agentId: KinAgentId }>`SELECT l.agent_id AS "agentId"
        FROM kin_leads l JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        WHERE l.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
        ORDER BY l.agent_id`.pipe(
        Effect.mapError(toPersistenceSqlError("KinPeople.backLeadChats")),
      );
      for (const lead of leads)
        yield* chats.value.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId: lead.agentId },
        );
    }
    if (Option.isSome(records))
      yield* noteTasks(records.value, personId, { orgId, personId }, "accessBack");
    if (Option.isSome(chats))
      yield* leaverBack(orgId, yield* person(orgId, personId), chats.value).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(sqlError("KinPeople.backLeaver")),
      );
  });
  /** A device still signed in as this person, who the owner has not removed. */
  const deviceLive = Effect.fn("KinPeople.deviceLive")(function* (
    orgId: string,
    personId: string,
    sessionId: string,
    now: number,
  ) {
    const rows = yield* sql`SELECT 1 FROM kin_session_bindings b
      JOIN auth_sessions a ON a.session_id = b.session_id
      JOIN kin_people p ON p.org_id = b.org_id AND p.person_id = b.person_id
      WHERE b.org_id = ${orgId} AND b.person_id = ${personId} AND b.session_id = ${sessionId}
      AND b.revoked_at IS NULL AND a.revoked_at IS NULL
      AND a.expires_at > ${DateTime.formatIso(DateTime.makeUnsafe(now))} AND p.removed_at IS NULL`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.deviceLive")),
    );
    return rows.length > 0;
  });
  const accept = Effect.fn("KinPeople.accept")(function* (input: KinInviteAcceptRequest) {
    const parts = input.secret.split(".");
    if (parts.length !== 3 || parts[0] !== identity.owner.orgId) return yield* missing;
    const [orgId, inviteId, secret] = parts as [string, string, string];
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          const rows = yield* sql<{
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
          made_by_session_id, sees_json, sees_by_person_id FROM kin_people_invites
          WHERE org_id = ${orgId} AND invite_id = ${inviteId}
          AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} ORDER BY invite_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.accept")),
          );
          const row = rows[0];
          if (
            !row ||
            isOwnerHimself(identity.owner, row.person_id) ||
            !/^[a-f0-9]{64}$/.test(row.secret_hash) ||
            !NodeCrypto.timingSafeEqual(hash(secret), Buffer.from(row.secret_hash, "hex"))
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
          if (row.made_by_person_id === null && row.made_by_session_id !== null) {
            const [maker] = yield* sql<{ revoked: number; personId: KinPersonId | null }>`SELECT
                a.revoked_at IS NOT NULL AS revoked, b.person_id AS "personId"
              FROM auth_sessions a
              LEFT JOIN kin_session_bindings b ON b.org_id = ${orgId} AND b.session_id = a.session_id
              WHERE a.session_id = ${row.made_by_session_id}`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.inviteMaker")),
            );
            if (
              maker?.revoked === 1 ||
              (maker?.personId != null &&
                !(yield* holdsPeople(identity.owner.orgId, maker.personId)))
            )
              return yield* missing;
          }
          const consumed = yield* sql`UPDATE kin_people_invites SET consumed_at = ${now}
        WHERE org_id = ${orgId} AND invite_id = ${row.invite_id} AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} RETURNING invite_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.consume")),
          );
          if (!consumed.length) return yield* missing;
          const personId = KinPersonId.make(row.person_id ?? NodeCrypto.randomUUID());
          if (row.person_id) yield* bringBack(identity.owner.orgId, personId);
          if (!row.person_id) {
            const handle = yield* uniqueHandle(identity.owner.orgId, row.handle, now);
            // A new teammate starts with client names and shared docs, money off, unless the
            // invite chose otherwise and whoever chose is owner-level now, read in this transaction.
            const chosen = row.sees_json === null ? Option.none() : decodeSees(row.sees_json);
            const chooser = row.sees_by_person_id;
            const granted =
              Option.isSome(chosen) &&
              chooser !== null &&
              (isOwnerHimself(identity.owner, chooser) ||
                (yield* level(identity.owner.orgId, KinPersonId.make(chooser))));
            const sees = granted ? chosen.value : KIN_NEW_TEAMMATE_SEES;
            yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access,
            sees_clients, sees_money)
          VALUES (${personId}, ${orgId}, ${handle}, ${row.display_name}, ${DateTime.formatIso(DateTime.makeUnsafe(now))}, 'member',
            ${sees.clients ? 1 : 0}, ${sees.money ? 1 : 0})`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.insertPerson")),
            );
            yield* scopesMoved(identity.owner.orgId, "KinPeople.insertPersonScopes");
          }
          const member = yield* person(identity.owner.orgId, personId);
          const issued = yield* sessions
            .issue({
              scopes: [AuthKinChatScope],
              subject: KIN_MEMBER_SUBJECT,
              ttl: KIN_MEMBER_SESSION_TTL,
              client: {
                label: input.label ?? row.display_name,
                deviceType: input.deviceType ?? "mobile",
              },
            })
            .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.issue")));
          yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at,
          parent_session_id, link_id)
          VALUES (${issued.sessionId}, ${orgId}, ${personId}, ${now}, ${parent}, ${row.invite_id})`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.bind")),
          );
          yield* sql`INSERT INTO kin_auth_paired_sessions (session_id, via, created_at)
            VALUES (${issued.sessionId}, 'one-time-token', ${now})`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.pair")),
          );
          yield* refresh.touch(identity.owner.orgId, "people");
          // Said inside Kin too, so someone with no phone for notifications still hears of it:
          // in their chat with the Team agent, or, with none, in each of their own direct chats.
          const told: Array<KinChatId> = [];
          const teamAgent = Option.isSome(chats)
            ? yield* LeadAccess.teamAgent(member.orgId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(toPersistenceSqlError("KinPeople.teamAgent")),
              )
            : null;
          if (Option.isSome(chats)) {
            // A teammate restricted from it hears in their own chats instead; joining goes on.
            if (
              teamAgent !== null &&
              (yield* Reach.reaches(
                member.orgId,
                Reach.person(personId),
                Reach.agent(teamAgent),
              ).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(toPersistenceSqlError("KinPeople.teamAgentReach")),
              ))
            )
              told.push(
                (yield* chats.value.createDirect(
                  { _tag: "person", orgId: member.orgId, personId },
                  { orgId: member.orgId, agentId: teamAgent },
                )).chatId,
              );
          }
          if (parent !== null)
            yield* postPersonDeviceNotice(
              member.orgId,
              personId,
              `device-linked:${issued.sessionId}`,
              KIN_DEVICE_LINKED_NOTICE,
              now,
              told,
            );
          if (
            parent !== null &&
            !isOwnerHimself(identity.owner, personId) &&
            Option.isSome(chats) &&
            teamAgent !== null
          ) {
            const { chatId } = yield* chats.value.createDirect(
              { _tag: "person", orgId: member.orgId, personId: identity.owner.personId },
              { orgId: member.orgId, agentId: teamAgent },
            );
            const notice = yield* repo
              .insertMessage({
                orgId: member.orgId,
                chatId,
                audience: "chat",
                messageId: KinMessageId.make(`device-linked-owner:${issued.sessionId}`),
                author: { _tag: "system" },
                kind: "text",
                body: kinDeviceLinkedOwnerNotice(member.displayName),
                intent: null,
                mentions: [],
                replyTo: null,
                widgetId: null,
                floorRunId: null,
                status: "posted",
                sentBy: null,
                clientMessageId: null,
                createdAt: iso(now),
                editedAt: null,
                silent: true,
              })
              .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.linkedOwnerNotice")));
            yield* sql.afterCommit(
              hub.publish({ type: "message.posted", orgId: member.orgId, message: notice }),
            );
          }
          if (Option.isSome(groups)) yield* groups.value.joinCompany(member.orgId, personId);
          return {
            orgId: member.orgId,
            person: member,
            sessionId: issued.sessionId,
            accessToken: issued.token,
            expiresAt: DateTime.formatIso(issued.expiresAt),
            linked: parent !== null,
          };
        }),
      )
      .pipe(
        Effect.mapError(sqlError("KinPeople.accept")),
        // Every device a person links themself is announced on their phones, after it commits.
        Effect.tap((accepted) =>
          accepted.linked && Option.isSome(push)
            ? push.value.notify({
                _tag: "device",
                orgId: accepted.orgId,
                sessionId: accepted.sessionId,
              })
            : Effect.void,
        ),
        Effect.map(({ linked: _, ...accepted }) => accepted),
      );
  });
  const list = Effect.fn("KinPeople.list")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    if (orgId !== identity.owner.orgId) return yield* missing;
    const caller = (yield* identity.resolve(session)).find((p) => p.orgId === orgId);
    if (caller === undefined) return yield* denied;
    const isOwner = yield* level(orgId, caller.personId);
    const full = isOwner || (yield* holdsPeople(orgId, caller.personId));
    const rows =
      yield* sql`SELECT person_id AS "personId", org_id AS "orgId", handle, display_name AS "displayName",
      github_login AS "githubLogin", ${sql.literal(accessSql("kin_people"))} AS access, created_at AS "createdAt" FROM kin_people WHERE org_id = ${orgId} ORDER BY handle, person_id`.pipe(
        Effect.mapError(toPersistenceSqlError("KinPeople.list")),
      );
    const joined = yield* signedInPeople(orgId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("KinPeople.joined")),
    );
    // The owner opens Kin from their own session, never a teammate's binding, and is always there.
    const reachable = [...new Set([identity.owner.personId, ...joined])].toSorted();
    const people = rows.map(decodePerson);
    // Who this teammate may not message, as `Reach.mayReach` answers "restricted": both live,
    // neither owner level, and a live limit on the pair, in one read.
    const apart = isOwner
      ? undefined
      : yield* sql<{ personId: KinPersonId }>`SELECT p.person_id AS "personId"
          FROM kin_people p JOIN kin_people c ON c.org_id = p.org_id
            AND c.person_id = ${caller.personId}
          WHERE p.org_id = ${orgId} AND p.person_id <> c.person_id
            AND p.removed_at IS NULL AND c.removed_at IS NULL
            AND NOT ${sql.literal(isOwnerLevelSql("p"))} AND NOT ${sql.literal(isOwnerLevelSql("c"))}
            AND EXISTS (SELECT 1 FROM kin_reach_limits rl WHERE rl.org_id = p.org_id
              AND rl.one_kind = 'person' AND rl.other_kind = 'person' AND rl.lifted_at IS NULL
              AND ((rl.one_id = c.person_id AND rl.other_id = p.person_id)
                OR (rl.one_id = p.person_id AND rl.other_id = c.person_id)))
          ORDER BY p.handle, p.person_id`.pipe(
          Effect.map((found) => found.map((row) => row.personId)),
          Effect.mapError(toPersistenceSqlError("KinPeople.apart")),
        );
    // A member reads who is on the team, as their profiles already say, and who the owner is;
    // everyone else's access and places stay owner level or `people`.
    if (!full) {
      return {
        people: people.map(({ access, ...one }) => ({
          ...one,
          ...(access === "owner" ? { access } : {}),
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
      personId: KinPersonId;
      access: string | null;
    }>`SELECT person_id AS "personId", json_extract(removed_access_json, '$.access') AS access
      FROM kin_people WHERE org_id = ${orgId} AND removed_at IS NOT NULL ORDER BY person_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.listRemoved")),
    );
    // Only the owner changes levels, so only the owner reads the one they come back at.
    const ownerHimself = isOwnerHimself(identity.owner, caller.personId);
    const removed = kept.map(({ personId, access }) => ({
      personId,
      ...(ownerHimself && (access === "co_owner" || access === "member") ? { access } : {}),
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
  const placesFor = Effect.fn("KinPeople.placesFor")(
    function* (orgId: KinOrgId, personId: KinPersonId) {
      const places = yield* placesOf(orgId, personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      // Removed, their switches are the places a new link brings back.
      const [kept] = yield* sql<{ clients: number | null; money: number | null }>`SELECT
        json_extract(removed_access_json, '$.clients') AS clients,
        json_extract(removed_access_json, '$.money') AS money
      FROM kin_people WHERE org_id = ${orgId} AND person_id = ${personId}
        AND removed_at IS NOT NULL`;
      return {
        personId,
        clients: kept === undefined ? places.clients : kept.clients === 1,
        // Files is everyone's; kept on the wire for apps that still show the switch.
        docs: true,
        money: kept === undefined ? places.money : kept.money === 1,
        leads: places.leads,
      } satisfies KinPersonPlaces;
    },
    Effect.mapError(toPersistenceSqlError("KinPeople.places")),
  );
  const listInvites = Effect.fn("KinPeople.listInvites")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    const caller = yield* managesPeople(session, orgId);
    const now = (yield* DateTime.now).epochMilliseconds;
    const all = yield* sql<{
      inviteId: KinInviteId;
      personId: KinPersonId | null;
      displayName: string;
      handle: string;
      createdAt: number;
      expiresAt: number;
    }>`SELECT invite_id AS "inviteId", person_id AS "personId", display_name AS "displayName", handle,
      created_at AS "createdAt", expires_at AS "expiresAt" FROM kin_people_invites WHERE org_id = ${orgId}
      AND made_by_person_id IS NULL AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} ORDER BY created_at, invite_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.listInvites")),
    );
    // A link back for someone the caller can't act on (another co-owner) is the owner's alone.
    const rows = yield* Effect.filter(all, (row) =>
      row.personId === null
        ? Effect.succeed(true)
        : mayActOn(caller, orgId, row.personId).pipe(
            Effect.as(true),
            Effect.catchTags({ KinChatError: () => Effect.succeed(false) }),
          ),
    );
    return {
      invites: rows.map((row) => ({
        ...row,
        createdAt: DateTime.formatIso(DateTime.makeUnsafe(row.createdAt)),
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(row.expiresAt)),
      })),
    };
  });
  const revokeInvite = Effect.fn("KinPeople.revokeInvite")(function* (
    session: AuthenticatedSession,
    input: KinPeopleRevokeInviteInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const caller = yield* managesPeople(session, input.orgId);
          const now = (yield* DateTime.now).epochMilliseconds;
          const [target] = yield* sql<{ person_id: KinPersonId | null }>`SELECT person_id
            FROM kin_people_invites WHERE org_id = ${input.orgId} AND invite_id = ${input.inviteId}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.revokeInviteFor")),
          );
          if (target?.person_id != null) yield* mayActOn(caller, input.orgId, target.person_id);
          const rows = yield* sql`UPDATE kin_people_invites SET revoked_at = ${now}
            WHERE org_id = ${input.orgId} AND invite_id = ${input.inviteId} AND made_by_person_id IS NULL
            AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now} RETURNING invite_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.revokeInvite")),
          );
          if (!rows.length) return yield* missing;
          yield* refresh.touch(input.orgId, "people");
          return { revoked: true };
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.revokeInvite")));
  });
  /** A device's unspent teammate join links: what removing or signing it out ends. */
  const openInvitesFrom = (orgId: KinOrgId, sessionId: Statement.Fragment, now: number) =>
    sql`(SELECT COUNT(*) FROM kin_people_invites i WHERE i.org_id = ${orgId}
      AND i.made_by_session_id = ${sessionId} AND i.made_by_person_id IS NULL
      AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ${now})`;
  const deviceRows = Effect.fn("KinPeople.deviceRows")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    const now = (yield* DateTime.now).epochMilliseconds;
    return yield* sql<{
      session_id: AuthSessionId;
      parent_session_id: AuthSessionId | null;
      link_id: KinInviteId | null;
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
        a.last_connected_at, (SELECT COUNT(*) FROM kin_tasks_keys k WHERE k.org_id = b.org_id
          AND k.person_id = b.person_id AND k.made_by_session_id = b.session_id
          AND ${liveKey(sql, now)}) AS keys_made,
        ${openInvitesFrom(orgId, sql`b.session_id`, now)} AS invites_made FROM kin_session_bindings b
        LEFT JOIN auth_sessions a ON a.session_id = b.session_id
        WHERE b.org_id = ${orgId} AND b.person_id = ${personId} ORDER BY b.bound_at, b.session_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.listDevices")),
    );
  });
  const shownDeviceName = (label: string | null, deviceType: string | null): string => {
    const clean = label === null ? "" : kinShownClientLabel(label).replace(/\s+/g, " ").trim();
    if (clean.length > 0) return clean;
    if (deviceType === "mobile") return "Phone";
    if (deviceType === "desktop") return "Computer";
    return "Device";
  };
  const personDirectNoticeChats = Effect.fn("KinPeople.personDirectNoticeChats")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
    initial: ReadonlyArray<KinChatId> = [],
  ) {
    const told: Array<KinChatId> = [...initial];
    if (told.length === 0 && Option.isSome(chats)) {
      const teamAgent = yield* LeadAccess.teamAgent(orgId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(toPersistenceSqlError("KinPeople.teamAgent")),
      );
      if (
        teamAgent !== null &&
        (yield* Reach.reaches(orgId, Reach.person(personId), Reach.agent(teamAgent)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("KinPeople.teamAgentReach")),
        ))
      ) {
        told.push(
          (yield* chats.value.createDirect(
            { _tag: "person", orgId, personId },
            { orgId, agentId: teamAgent },
          )).chatId,
        );
      }
    }
    if (told.length === 0) {
      for (const joined of yield* repo
        .listMembersByPerson({ orgId, personId })
        .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.linkedNoticeChats")))) {
        if (joined.leftAt !== null) continue;
        const chat = yield* repo
          .getChat({ orgId, chatId: joined.chatId })
          .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.linkedNoticeChat")));
        if (Option.isSome(chat) && chat.value.kind === "direct") told.push(joined.chatId);
      }
    }
    return [...new Set(told)];
  });
  const postPersonDeviceNotice = Effect.fn("KinPeople.postPersonDeviceNotice")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
    key: string,
    body: string,
    now: number,
    initial: ReadonlyArray<KinChatId> = [],
  ) {
    for (const chatId of yield* personDirectNoticeChats(orgId, personId, initial)) {
      const notice = yield* repo
        .insertMessage({
          orgId,
          chatId,
          audience: "chat",
          messageId: KinMessageId.make(`${key}:${chatId}`),
          author: { _tag: "system" },
          kind: "text",
          body,
          intent: null,
          mentions: [],
          replyTo: null,
          widgetId: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          clientMessageId: null,
          createdAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
          editedAt: null,
        })
        .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.linkedNotice")));
      yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId, message: notice }));
    }
  });
  /** Whether the caller reaches this person's devices as the owner level, not as themself. */
  const asOwnerLevel = (caller: { readonly personId: KinPersonId }, personId: KinPersonId) =>
    caller.personId !== personId;
  const pairedOwnerDevices = Effect.fn("KinPeople.pairedOwnerDevices")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    const active = yield* sessions
      .listActive()
      .pipe(Effect.mapError(sqlError("KinPeople.ownerDevices")));
    const candidates = active.filter((device) => {
      if (device.sessionId === session.sessionId) return true;
      const granted = device.permissions ?? device.scopes;
      return (
        !granted.includes(AuthKinChatScope) &&
        AuthStandardClientScopes.every((scope) => granted.includes(scope))
      );
    });
    if (candidates.length === 0) return [];
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{ sessionId: AuthSessionId; keysMade: number; invitesMade: number }>`
      SELECT a.session_id AS "sessionId", (SELECT COUNT(*) FROM kin_tasks_keys k
        WHERE k.org_id = ${orgId} AND k.person_id = ${identity.owner.personId}
          AND k.made_by_session_id = a.session_id AND ${liveKey(sql, now)}) AS "keysMade",
        ${openInvitesFrom(orgId, sql`a.session_id`, now)} AS "invitesMade"
      FROM auth_sessions a
      LEFT JOIN kin_auth_paired_sessions p ON p.session_id = a.session_id
      WHERE a.session_id IN ${sql.in(candidates.map((device) => device.sessionId))}
        AND (a.session_id = ${session.sessionId} OR p.session_id IS NOT NULL)
    `.pipe(Effect.mapError(sqlError("KinPeople.ownerDevices")));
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
      !granted.includes(AuthKinChatScope) &&
      AuthStandardClientScopes.every((scope) => granted.includes(scope))
    );
  };
  /**
   * Whether a session is the owner's device row: the newest owner-scope session on its device key,
   * as the owner's list draws it. A later narrower session doesn't replace it; a later pairing does.
   */
  const ownerKeyedDevice = Effect.fn("KinPeople.ownerKeyedDevice")(function* (sessionId: string) {
    const rows = yield* sql<{ session_id: string; scopes: string }>`SELECT s.session_id, s.scopes
      FROM kin_auth_session_keys k JOIN auth_sessions s ON s.session_id = k.session_id
      WHERE k.proof_key_thumbprint = (SELECT proof_key_thumbprint FROM kin_auth_session_keys
          WHERE session_id = ${sessionId})
        AND s.subject <> ${KIN_MEMBER_SUBJECT}
      ORDER BY s.issued_at DESC, s.session_id DESC`.pipe(
      Effect.mapError(sqlError("KinPeople.ownerKeyedDevice")),
    );
    return rows.find((row) => ownerScoped(row.scopes))?.session_id === sessionId;
  });
  /** Each device key's newest session among a person's `rows` (oldest first): that key's row. */
  const newestOnKeys = Effect.fn("KinPeople.newestOnKeys")(function* (
    rows: ReadonlyArray<{ readonly session_id: string }>,
  ) {
    const keyed =
      rows.length === 0
        ? []
        : yield* sql<{ session_id: string; key: string }>`SELECT session_id,
              proof_key_thumbprint AS key FROM kin_auth_session_keys
            WHERE session_id IN ${sql.in(rows.map((row) => row.session_id))}`.pipe(
            Effect.mapError(sqlError("KinPeople.newestOnKeys")),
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
  const present = Effect.fn("KinPeople.present")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    const rows = yield* sql`SELECT 1 FROM kin_people WHERE org_id = ${orgId}
      AND person_id = ${personId} AND removed_at IS NULL`.pipe(
      Effect.mapError(sqlError("KinPeople.present")),
    );
    return rows.length > 0;
  });
  /**
   * The owner's own devices signed out on purpose and still kept out (`proofKeyRevoked`, as the
   * lift reads it), one per device key: its newest owner session, however narrow a later one is.
   * Signing out drops their pairing marks, so they are found by their keys.
   */
  const blockedOwnerDevices = Effect.fn("KinPeople.blockedOwnerDevices")(function* () {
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
      FROM kin_auth_session_keys k JOIN auth_sessions s ON s.session_id = k.session_id
      WHERE s.subject <> ${KIN_MEMBER_SUBJECT}
        AND ${proofKeyRevoked(sql, sql`k.proof_key_thumbprint`)}
      ORDER BY s.issued_at DESC, s.session_id DESC`.pipe(
      Effect.mapError(sqlError("KinPeople.blockedOwnerDevices")),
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
  const listDevices = Effect.fn("KinPeople.listDevices")(function* (
    session: AuthenticatedSession,
    input: KinPeopleListDevicesInput,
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
          Effect.mapError(sqlError("KinPeople.deviceBlockState")),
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
          label: r.client_label === null ? null : kinShownClientLabel(r.client_label),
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
  const revokeDevice = Effect.fn("KinPeople.revokeDevice")(function* (
    session: AuthenticatedSession,
    input: KinPeopleRevokeDeviceInput,
  ) {
    if (isOwnerHimself(identity.owner, input.personId)) {
      yield* deviceViewer(session, input.orgId, input.personId);
      const devices = yield* pairedOwnerDevices(session, input.orgId);
      const target = devices.find(
        (device) => device.sessionId === input.sessionId && device.removable,
      );
      if (target === undefined) return yield* missing;
      if (Option.isNone(auth))
        return yield* new KinChatError({
          reason: "unavailable",
          message: "Avalon Flow is unavailable.",
        });
      const revoked = yield* auth.value
        .revokeClientSession(session.sessionId, input.sessionId)
        .pipe(
          Effect.mapError((cause) =>
            cause._tag === "ServerAuthForbiddenOperationError"
              ? new KinChatError({
                  reason: "not_allowed",
                  message: "You cannot remove the device you are using.",
                })
              : toPersistenceSqlError("KinPeople.revokeOwnerDevice")(cause),
          ),
        );
      if (revoked) {
        yield* refresh.touch(input.orgId, "people");
        const from = devices.find((device) => device.current);
        // The device is already signed out: a notice that cannot be posted must not fail the call.
        if (from !== undefined && from.sessionId !== input.sessionId) {
          const now = (yield* DateTime.now).epochMilliseconds;
          yield* sql
            .withTransaction(
              postPersonDeviceNotice(
                input.orgId,
                input.personId,
                `device-removed:${input.sessionId}`,
                kinDeviceRemovedNotice(
                  shownDeviceName(target.label, target.deviceType),
                  shownDeviceName(from.label, from.deviceType),
                ),
                now,
              ),
            )
            .pipe(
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
          yield* mayActOn(caller, input.orgId, input.personId);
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
          const bound = yield* sql`UPDATE kin_session_bindings SET revoked_at = ${now}
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
            AND session_id = ${input.sessionId} AND revoked_at IS NULL RETURNING session_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.revoke")),
          );
          // Signing the session out ends only this device, its open links, and its coding keys.
          yield* sessions
            .revoke(input.sessionId)
            .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.revokeSession")));
          if (
            bound.length > 0 &&
            caller.personId === input.personId &&
            input.sessionId !== session.sessionId
          ) {
            const from = rows.find((r) => r.session_id === session.sessionId);
            yield* postPersonDeviceNotice(
              input.orgId,
              input.personId,
              `device-removed:${input.sessionId}`,
              kinDeviceRemovedNotice(
                shownDeviceName(target.client_label, target.client_device_type),
                shownDeviceName(from?.client_label ?? null, from?.client_device_type ?? null),
              ),
              now,
            );
          }
          yield* refresh.touch(input.orgId, "people");
          return bound;
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.revokeDevice")));
    return { revoked: gone.length > 0 };
  });
  /**
   * An owner lets a device that was signed out on purpose pair again: its key's block is lifted
   * (`letBackIn`), nothing more. Only from a session that manages access (the RPC's scope, read
   * again here) and only by the owner level, for the devices it may sign out; the owner's own
   * devices are the owner's alone.
   */
  const letDeviceBackIn = Effect.fn("KinPeople.letDeviceBackIn")(function* (
    session: AuthenticatedSession,
    input: KinPeopleLetDeviceBackInInput,
  ) {
    if (!session.scopes.includes(AuthAccessWriteScope))
      return yield* new KinChatError({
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
            yield* mayActOn(caller, input.orgId, input.personId);
            yield* person(input.orgId, input.personId);
            if (!(yield* present(input.orgId, input.personId))) return yield* missing;
            const rows = yield* deviceRows(input.orgId, input.personId);
            const newest = yield* newestOnKeys(rows);
            if (![...newest.values()].includes(input.sessionId)) return yield* missing;
          }
          return yield* letBackIn(input.sessionId, input.keptOutSince ?? null).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(sqlError("KinPeople.letDeviceBackIn")),
          );
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.letDeviceBackIn")));
    // A row drawn before a newer session on that device: what it names is no longer the device's state.
    if (outcome === "stale") return yield* missing;
    if (outcome === "lifted") yield* refresh.touch(input.orgId, "people");
    return { letBackIn: outcome === "lifted" };
  });
  const linkDevice = Effect.fn("KinPeople.linkDevice")(function* (
    session: AuthenticatedSession,
    input: KinPeopleLinkDeviceInput,
  ) {
    const caller = yield* callerIn(session, input.orgId);
    // The owner's own devices pair with T3 Code; a link would make the owner a teammate.
    if (isOwnerHimself(identity.owner, caller.personId))
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "The owner links devices from Settings, Sharing & access.",
      });
    const secret = NodeCrypto.randomBytes(32).toString("base64url");
    const inviteId = KinInviteId.make(NodeCrypto.randomUUID());
    const expiresAt = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const now = (yield* DateTime.now).epochMilliseconds;
          const expiresAt = now + KIN_DEVICE_LINK_TTL_MINUTES * 60_000;
          // Checked here, not when the caller resolved: a "Remove access" or a removed device
          // that lands first leaves nothing to link from.
          if (!(yield* deviceLive(input.orgId, caller.personId, session.sessionId, now)))
            return yield* denied;
          const me = yield* person(input.orgId, caller.personId);
          // One open link per device: a new one replaces the last this device made, and no
          // other device can cancel it.
          yield* sql`UPDATE kin_people_invites SET revoked_at = ${now}
            WHERE org_id = ${input.orgId} AND made_by_session_id = ${session.sessionId}
            AND made_by_person_id IS NOT NULL AND consumed_at IS NULL AND revoked_at IS NULL`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.replaceLink")),
          );
          yield* sql`INSERT INTO kin_people_invites (invite_id, org_id, person_id, display_name, handle,
            secret_hash, made_by_person_id, made_by_session_id, created_at, expires_at)
            VALUES (${inviteId}, ${input.orgId}, ${caller.personId}, ${me.displayName}, ${me.handle},
            ${hash(secret).toString("hex")}, ${caller.personId}, ${session.sessionId},
            ${now}, ${expiresAt})`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.linkDevice")),
          );
          return expiresAt;
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.linkDevice")));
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
  const removeAccess = Effect.fn("KinPeople.removeAccess")(function* (
    session: AuthenticatedSession,
    input: KinPeopleRemoveAccessInput,
  ) {
    // Their own mailboxes are revoked inside, under the fence a send's hand-off takes.
    const mailboxIds = (yield* personConnections(input.orgId, input.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(sqlError("KinPeople.removeAccessMailboxes")),
    )).map((row) => row.connectionId);
    const removed = yield* Option.isSome(connections)
      ? connections.value.fenced(mailboxIds, removeAccessIn(session, input))
      : removeAccessIn(session, input);
    if (Option.isSome(connections)) yield* connections.value.forgetSignIns(input.personId);
    return removed;
  });
  const removeAccessIn = Effect.fnUntraced(function* (
    session: AuthenticatedSession,
    input: KinPeopleRemoveAccessInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a demotion, removal or take-back that lands first counts.
          const caller = yield* managesPeople(session, input.orgId);
          yield* mayActOn(caller, input.orgId, input.personId);
          if (caller.personId === input.personId)
            return yield* (yield* level(input.orgId, caller.personId))
              ? ownerOnly
              : askOwnerForSelfRemove;
          const now = yield* instanceClock.currentTimeMillis;
          const gone = yield* person(input.orgId, input.personId);
          const [earlier] = yield* sql<{ removedAt: number | null }>`SELECT
              removed_at AS "removedAt" FROM kin_people
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessEarlier")),
          );
          // Already removed: what was kept and its instant stay, so `bringBack` still finds all
          // it closed; what has opened since closes at that same instant.
          const before = earlier?.removedAt ?? null;
          const removedAt = before ?? now;
          const leftAt = DateTime.formatIso(DateTime.makeUnsafe(removedAt));
          if (before === null) {
            const paused =
              gone.access === "co_owner" ? yield* workflowsOn(input.orgId, input.personId) : [];
            // Removed, they hold no level anywhere; what they had is kept for a new link to restore.
            yield* sql`UPDATE kin_people SET removed_access_json = json_object('access', access,
                'clients', sees_clients, 'money', sees_money),
                access = 'member', sees_clients = 1, sees_money = 0,
                removed_at = ${now}
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessReset")),
            );
            yield* scopesMoved(input.orgId, "KinPeople.removeAccessScopes");
            yield* Handovers.forget(input.orgId, input.personId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            if (Option.isSome(chats))
              yield* chats.value
                .mootAsks({
                  orgId: input.orgId,
                  reason: { kind: "person_removed", personId: input.personId },
                })
                .pipe(Effect.mapError(sqlError("KinPeople.removeAccessAsks")));
            yield* viewMoved(input.orgId, input.personId);
            if (gone.access === "co_owner") yield* closeStranded(input.orgId, gone, paused);
            if (Option.isSome(records))
              yield* noteTasks(records.value, caller.personId, input, "accessRemoved");
            if (Option.isSome(chats))
              yield* leaverCards({ orgId: input.orgId, gone, removedAt: now }).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.provideService(KinChatService, chats.value),
                Effect.provideService(KinIdentity, identity),
                Effect.catchCause((cause) =>
                  Effect.logWarning("Kin couldn't ask who takes what a leaver looked after", {
                    cause,
                  }),
                ),
              );
            yield* leaverChatOwn({ orgId: input.orgId, gone, removedAt: now }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(KinRefreshObserver, refresh),
              Effect.provideService(KinChatRepository, repo),
              Effect.provideService(KinChatHub, hub),
              Effect.mapError(sqlError("KinPeople.removeAccessChatOwn")),
            );
            yield* pruneTaskChatsForLostAccess(input.orgId, [input.personId]).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(KinChatRepository, repo),
              Effect.provideService(KinChatHub, hub),
            );
          }
          // An unused link would let them straight back in.
          yield* sql`UPDATE kin_people_invites SET revoked_at = ${now}
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND consumed_at IS NULL
        AND revoked_at IS NULL`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessInvites")),
          );
          const rows = yield* sql<{
            session_id: AuthSessionId;
          }>`UPDATE kin_session_bindings SET revoked_at = ${now}
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND revoked_at IS NULL
        RETURNING session_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccess")),
          );
          const keys = yield* sql<{
            session_id: AuthSessionId;
          }>`UPDATE kin_tasks_keys SET revoked_at = ${now}
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND revoked_at IS NULL
        RETURNING session_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessKeys")),
          );
          yield* Effect.forEach([...rows, ...keys], (row) =>
            sessions
              .revoke(row.session_id)
              .pipe(Effect.mapError(toPersistenceSqlError("KinPeople.revokeSession"))),
          );
          yield* sql`DELETE FROM kin_push_devices
        WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessPush")),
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
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessMailbox")),
          );
          if (Option.isSome(chats))
            for (const widgetId of mailboxes.cards)
              yield* chats.value
                .closeReplaced({
                  orgId: input.orgId,
                  widgetId: KinWidgetId.make(widgetId),
                  outcome: { title: "Not sent", text: MAILBOX_GONE },
                })
                .pipe(Effect.mapError(sqlError("KinPeople.removeAccessMailboxCards")));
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
            Effect.mapError(sqlError("KinPeople.removeAccessQuestions")),
          );
          // Before leaving: their own chats with leads are found through their membership.
          const stopped = yield* onPersonRemoved(input).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("KinPeople.removeAccessTurns")),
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
            // Those who stay hear it as a change by one of them, as `KinGroups.removeMember` tells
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
              Effect.provideService(KinChatRepository, repo),
              Effect.provideService(KinChatHub, hub),
            );
          }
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
                stopped.turns.map((turn) => KinWakeupId.make(turn.wakeupId)),
              ),
            );
          return { revoked: true };
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.removeAccess")));
  });
  /**
   * Each open task, deal and client the person holds says, in its history, that `by` removed their
   * access or that they came back; it stays theirs either way, so no agent starts on it.
   */
  const noteTasks = Effect.fn("KinPeople.noteTasks")(function* (
    tasks: KinRecords["Service"],
    by: KinPersonId,
    input: { readonly orgId: KinOrgId; readonly personId: KinPersonId },
    field: "accessRemoved" | "accessBack",
  ) {
    const held = yield* sql<{ key: string; registerId: string }>`SELECT key,
        register_id AS "registerId" FROM kin_records
      WHERE org_id = ${input.orgId} AND owner_kind = 'person' AND owner_id = ${input.personId}
        AND ((register_id = 'work' AND state NOT IN ('done', 'dropped'))
          OR (register_id = 'deals' AND state = 'open')
          OR (register_id = 'clients' AND category IN ('client', 'prospect') AND state = 'open'))
      ORDER BY key`.pipe(Effect.mapError(toPersistenceSqlError("KinPeople.heldTasks")));
    const writer: Writer = { actor: { _tag: "person", personId: by }, via: "owner", askedBy: by };
    for (const task of held)
      yield* tasks.update(
        input.orgId,
        task.registerId === "deals" ? { ...writer, deal: true } : writer,
        task.key,
        {},
        undefined,
        [{ field, from: `person:${input.personId}`, to: null }],
      );
  });
  /** In the change that took their owner-level: the mail asks it left unconfirmable close. */
  const closeStranded = Effect.fn("KinPeople.closeStranded")(function* (
    orgId: KinOrgId,
    gone: Pick<KinPerson, "personId" | "displayName">,
    paused: ReadonlyArray<{ readonly id: string; readonly rev: number; readonly name: string }>,
  ) {
    const why = `${gone.displayName} is no longer a co-owner here, so this needs asking again.`;
    const now = yield* Clock.currentTimeMillis;
    const cards = yield* staleAsksStranded(orgId, gone.personId, why, now).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("KinPeople.strandedAsks")),
    );
    if (Option.isNone(chats)) return;
    for (const widgetId of cards)
      yield* chats.value.closeReplaced({
        orgId,
        widgetId: KinWidgetId.make(widgetId),
        outcome: { title: "Closed", text: `Closed: ${why}` },
      });
    yield* tellOwnersOrphaned(orgId, gone, paused).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(KinChatService, chats.value),
      Effect.mapError(toPersistenceSqlError("KinPeople.orphanedWorkflows")),
    );
  });
  /** Read before the change that takes their owner level, which pauses these (K300). */
  const workflowsOn = (orgId: KinOrgId, personId: KinPersonId) =>
    activeSharedWorkflows(orgId, personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(toPersistenceSqlError("KinPeople.workflowsOn")),
    );
  const setGithubLogin = Effect.fn("KinPeople.setGithubLogin")(function* (
    session: AuthenticatedSession,
    input: KinPeopleSetGithubLoginInput,
  ) {
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const caller = (yield* identity.resolve(session)).find((p) => p.orgId === input.orgId);
          if (caller === undefined) return yield* missing;
          const current = yield* person(input.orgId, input.personId);
          const own = caller.personId === input.personId;
          const isOwner = yield* level(input.orgId, caller.personId);
          const manages = isOwner || (yield* holdsPeople(input.orgId, caller.personId));
          if (own && input.confirm === true && !isOwner) return yield* askOwnerForOwnGithub;
          if (!own && !manages) return yield* denied;
          if (!own) yield* mayActOn(caller, input.orgId, input.personId);

          const { githubLogin } = input;
          if (input.confirm === true) {
            const [active] = yield* sql<{ pending: string | null }>`
              SELECT github_login_pending AS pending FROM kin_people
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND removed_at IS NULL`;
            if (
              active === undefined ||
              githubLogin === null ||
              githubLogin !== (active.pending ?? current.githubLogin)
            )
              return yield* new KinChatError({
                reason: "invalid_state",
                message: "The GitHub username changed. Check it before confirming.",
              });
          }
          if (githubLogin !== null) {
            const clashes =
              yield* sql`SELECT person_id FROM kin_people WHERE org_id = ${input.orgId}
              AND lower(github_login) = lower(${githubLogin}) AND person_id != ${input.personId} ORDER BY person_id`.pipe(
                Effect.mapError(toPersistenceSqlError("KinPeople.githubLoginClash")),
              );
            if (clashes.length)
              return yield* new KinChatError({
                reason: "not_allowed",
                message: "That GitHub login is already linked to someone.",
              });
          }
          const pending =
            !(own ? isOwner : manages) &&
            githubLogin !== null &&
            githubLogin !== current.githubLogin;
          yield* sql`UPDATE kin_people
            SET github_login = ${pending ? null : githubLogin},
                github_login_pending = ${pending ? githubLogin : null}
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.setGithubLogin")),
          );
          yield* refresh.touch(input.orgId, "people");
          return { ...current, githubLogin: pending ? null : githubLogin };
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.setGithubLogin")));
  });
  const setAccess = Effect.fn("KinPeople.setAccess")(function* (
    session: AuthenticatedSession,
    input: KinPeopleSetAccessInput,
  ) {
    if (isOwnerHimself(identity.owner, input.personId)) return yield* ownerOnly;
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Read here, so a sign-out that lands first counts.
          const caller = yield* callerIn(session, input.orgId);
          if (!(yield* level(input.orgId, caller.personId))) return yield* askOwnerForLevel;
          if (!isOwnerHimself(identity.owner, caller.personId)) return yield* ownerOnly;
          // Removed, it is the level a new link brings back; the row stays a member's meanwhile.
          // `$.from` keeps the level they were removed at, for `bringBack`.
          const kept = yield* sql`UPDATE kin_people
            SET removed_access_json = json_set(json_insert(removed_access_json, '$.from',
                json_extract(removed_access_json, '$.access')), '$.access', ${input.access})
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
              AND removed_at IS NOT NULL AND removed_access_json IS NOT NULL
            RETURNING person_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.setAccess")),
          );
          if (kept.length > 0) {
            yield* refresh.touch(input.orgId, "people");
            return yield* person(input.orgId, input.personId);
          }
          const was = yield* person(input.orgId, input.personId);
          const before = was.access;
          if (before === input.access) return yield* person(input.orgId, input.personId);
          const paused =
            before === "co_owner" && input.access === "member"
              ? yield* workflowsOn(input.orgId, input.personId)
              : [];
          yield* sql`UPDATE kin_people SET access = ${input.access}
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId} AND access IS NOT 'owner'`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.setAccess")),
          );
          yield* scopesMoved(input.orgId, "KinPeople.setAccessScopes");
          if (input.access === "co_owner")
            yield* Handovers.forget(input.orgId, input.personId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
          yield* viewMoved(input.orgId, input.personId);
          if (before === "co_owner" && input.access === "member") {
            yield* closeStranded(input.orgId, was, paused);
            // A member can't invite: what they sent as a co-owner and nobody used goes, from any
            // of their sessions, ended ones too.
            yield* sql`UPDATE kin_people_invites SET revoked_at = ${yield* Clock.currentTimeMillis}
              WHERE org_id = ${input.orgId} AND made_by_person_id IS NULL
                AND consumed_at IS NULL AND revoked_at IS NULL
                AND made_by_session_id IN (SELECT session_id FROM kin_session_bindings
                  WHERE org_id = ${input.orgId} AND person_id = ${input.personId})`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.demoteInvites")),
            );
          }
          if (input.access === "co_owner") {
            const joinedAt = DateTime.formatIso(
              DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
            ) as never;
            const rooms = yield* sql<{
              chatId: string;
              memberId: string | null;
              leftAt: string | null;
              mutedUntil: string | null;
            }>`
              SELECT c.chat_id AS "chatId", m.member_id AS "memberId",
                m.left_at AS "leftAt", m.muted_until AS "mutedUntil"
              FROM kin_chats c
              LEFT JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
                AND m.principal_kind = 'person' AND m.person_id = ${input.personId}
              WHERE c.org_id = ${input.orgId} AND c.team_id = ${KIN_TEAM_ROOM_TEAM_ID}
                AND c.archived_at IS NULL
              ORDER BY c.chat_id, m.member_id`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.teamAccess")),
            );
            for (const room of rooms) {
              if (room.memberId !== null && room.leftAt === null) {
                yield* gainedChat(
                  { ...input, chatId: room.chatId, memberId: room.memberId },
                  false,
                );
                continue;
              }
              const added = yield* repo.addMember({
                orgId: input.orgId,
                chatId: KinChatId.make(room.chatId),
                memberId: KinMemberId.make(room.memberId ?? NodeCrypto.randomUUID()),
                principal: { _tag: "person", personId: input.personId },
                role: "member",
                joinedAt,
                leftAt: null,
                mutedUntil: (room.mutedUntil ?? TEAM_ROOM_MUTED) as never,
              });
              yield* settleSharedChat({
                orgId: input.orgId,
                chatId: room.chatId,
                personId: input.personId,
              });
              yield* sql.afterCommit(
                hub.publish({
                  type: "member.updated",
                  orgId: input.orgId,
                  chatId: added.chatId,
                  member: added,
                }),
              );
            }
          }
          // A co-owner talks to every agent in their own chat with it, never in the owner's.
          if (input.access === "co_owner" && Option.isSome(chats)) {
            const leads = yield* sql<{ agentId: KinAgentId }>`SELECT l.agent_id AS "agentId"
              FROM kin_leads l JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
              WHERE l.org_id = ${input.orgId} AND a.role = 'lead' AND a.retired_at IS NULL
              ORDER BY l.agent_id`.pipe(Effect.mapError(toPersistenceSqlError("KinPeople.leads")));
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
                }).pipe(Effect.mapError(toPersistenceSqlError("KinPeople.setAccessFloor"))));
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
                  Effect.mapError(toPersistenceSqlError("KinPeople.setAccessTurns")),
                )),
              );
            }
          // A member writes only to the leads they were let message; after the aborts, so
          // what those turns held is dropped too, not queued again. Also leave the Team room so
          // agent turns there stay owner-only.
          if (before === "co_owner" && input.access === "member") {
            const leftAt = DateTime.formatIso(
              DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
            ) as never;
            const teamRows = yield* sql<{ chatId: string; memberId: string }>`
              SELECT c.chat_id AS "chatId", m.member_id AS "memberId"
              FROM kin_chats c JOIN kin_chat_members m USING (org_id, chat_id)
              WHERE c.org_id = ${input.orgId} AND c.team_id = ${KIN_TEAM_ROOM_TEAM_ID}
                AND m.principal_kind = 'person' AND m.person_id = ${input.personId}
                AND m.left_at IS NULL
              ORDER BY c.chat_id, m.member_id`.pipe(
              Effect.mapError(toPersistenceSqlError("KinPeople.teamLeave")),
            );
            for (const room of teamRows) {
              const target = {
                orgId: input.orgId,
                chatId: KinChatId.make(room.chatId),
                memberId: KinMemberId.make(room.memberId),
              };
              for (const item of yield* repo.leaveChat({ ...target, leftAt }))
                yield* sql.afterCommit(
                  hub.publish({ type: "waiting.updated", orgId: input.orgId, item }),
                );
              const gone = yield* repo.getMember(target);
              if (Option.isSome(gone))
                yield* sql.afterCommit(
                  hub.publish({ type: "member.removed", orgId: input.orgId, member: gone.value }),
                );
            }
            yield* closeUngranted({ repo, hub, presence }, input.orgId, input.personId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            yield* pruneTaskChatsForLostAccess(input.orgId, [input.personId]).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(KinChatRepository, repo),
              Effect.provideService(KinChatHub, hub),
            );
          }
          if (turns.length > 0 && Option.isSome(stop))
            yield* sql.afterCommit(
              stop.value.abortTurns(
                input.orgId,
                turns.map((turn) => KinWakeupId.make(turn.wakeupId)),
              ),
            );
          yield* refresh.touch(input.orgId, "people");
          yield* refresh.touch(input.orgId, "leads");
          return yield* person(input.orgId, input.personId);
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.setAccess")));
  });
  const accessMe = Effect.fn("KinPeople.accessMe")(function* (
    session: AuthenticatedSession,
    input: KinAccessMeInput,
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
      Effect.provideService(KinIdentity, identity),
    );
    const publicUrl = yield* publicAddress();
    const all = access === "owner" || access === "co_owner";
    return {
      personId: caller.personId,
      access,
      places: all
        ? { clients: true, docs: true, money: true }
        : { clients: places.clients, docs: true, money: places.money },
      leads: places.leads,
      refused,
      shell: yield* shellFor(
        input.orgId,
        all ? KIN_OWNER_LEVEL : viewerOfPeople([caller.personId]),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      ...(yield* companyMoney(input.orgId).pipe(
        Effect.map(({ homeCurrency, country, financialYearStartMonth }) => ({
          homeCurrency,
          country,
          financialYearStartMonth,
        })),
        Effect.provideService(SqlClient.SqlClient, sql),
      )),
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
  const handoversOf = Effect.fnUntraced(function* (orgId: KinOrgId, personId: KinPersonId) {
    const handovers = yield* Handovers.heldBy(orgId, personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    return handovers.length === 0 ? {} : { handovers };
  });
  const setPlaces = Effect.fn("KinPeople.setPlaces")(function* (
    session: AuthenticatedSession,
    input: KinPeopleSetPlacesInput,
  ) {
    const caller = yield* callerIn(session, input.orgId);
    if (!(yield* level(input.orgId, caller.personId))) return yield* askOwnerForPlaces;
    if (yield* level(input.orgId, input.personId))
      return yield* new KinChatError({
        reason: "invalid_state",
        message: "The owner and co-owners see every place.",
      });
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const flag = (on: boolean | undefined) => (on === undefined ? null : on ? 1 : 0);
          // Removed, they are the places a new link brings back.
          const kept = yield* sql`UPDATE kin_people SET removed_access_json = json_set(
                removed_access_json,
                '$.clients', COALESCE(${flag(input.clients)}, json_extract(removed_access_json, '$.clients')),
                '$.money', COALESCE(${flag(input.money)}, json_extract(removed_access_json, '$.money')))
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}
              AND removed_at IS NOT NULL AND removed_access_json IS NOT NULL
            RETURNING person_id`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.setPlaces")),
          );
          if (kept.length > 0) {
            yield* refresh.touch(input.orgId, "people");
            return yield* placesFor(input.orgId, input.personId);
          }
          const changed = yield* Handovers.switchPlaces(input.orgId, input.personId, input).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(KinChatRepository, repo),
            Effect.provideService(KinChatHub, hub),
            Effect.provideService(KinRefreshObserver, refresh),
            (e) =>
              Option.isSome(records) ? Effect.provideService(e, KinRecords, records.value) : e,
          );
          if (!changed) return yield* missing;
          return yield* placesFor(input.orgId, input.personId);
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.setPlaces")));
  });
  const transferScope = Effect.fn("KinPeople.transferScope")(function* (
    session: AuthenticatedSession,
    input: KinScopeTransferInput,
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
              { table: "kin_chats", entityId: input.chatId, nextScopeId: input.scopeId },
            )
            .pipe(Effect.mapError(sqlError("KinPeople.transferScope")));
          // A turn built for the owners alone must not finish in a chat others now read.
          if (moved.widened) {
            const turns = yield* abortChatTurns({
              orgId: input.orgId,
              chatId: input.chatId,
              personId: null,
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.mapError(toPersistenceSqlError("KinPeople.transferScopeTurns")),
            );
            if (turns.length > 0 && Option.isSome(stop))
              yield* sql.afterCommit(
                stop.value.abortTurns(
                  input.orgId,
                  turns.map((turn) => KinWakeupId.make(turn.wakeupId)),
                ),
              );
          }
          return moved;
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.transferScope")));
  });
  const profileRows = Effect.fn("KinPeople.profileRows")(
    function* (orgId: KinOrgId, personId?: KinPersonId) {
      const rows = yield* sql<Parameters<typeof decodeProfile>[0]>`SELECT person_id AS "personId",
        display_name AS "displayName", handle, avatar_attachment_id AS "pictureId",
        role_tags_json AS "roleTags", skills, time_zone AS "timeZone", work_hours_json AS "workHours",
        talk_style AS "talkStyle", quiet_hours_json AS "quietHours", away_until AS away,
        removed_at IS NOT NULL AS removed
      FROM kin_people WHERE org_id = ${orgId}
        ${personId === undefined ? sql`` : sql`AND person_id = ${personId}`}
      ORDER BY display_name, person_id`;
      const now = yield* Clock.currentTimeMillis;
      const company = rows.some((row) => row.away !== null)
        ? yield* ownerZone(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))
        : "UTC";
      // Away ends on its day, on their own clock: the profile stops saying it then.
      return rows.map((row) =>
        decodeProfile(row, (day, zone) => stillAway(day, validZone(zone) ?? company, now)),
      );
    },
    Effect.mapError(toPersistenceSqlError("KinPeople.profiles")),
  );
  /** Everyone in the org, as they describe themselves. Any person of the org reads it. */
  const profiles = Effect.fn("KinPeople.profiles")(function* (
    session: AuthenticatedSession,
    orgId: KinOrgId,
  ) {
    const people = yield* identity.resolve(session);
    if (!people.some((p) => p.orgId === orgId)) return yield* missing;
    const rows = yield* profileRows(orgId);
    const person = people.find((p) => p.orgId === identity.owner.orgId);
    const ownerLevelReader =
      person !== undefined &&
      (yield* mayActAsOwner(orgId, person.personId, identity.owner).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ));
    const peopleManager =
      ownerLevelReader || (person !== undefined && (yield* holdsPeople(orgId, person.personId)));
    const reader = people.find((p) => p.orgId === orgId);
    const [settings] = yield* sql<{ hours: string }>`SELECT quiet_hours_json AS hours
      FROM kin_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.quietHours")),
    );
    const quietHours = Option.getOrElse(decodeQuiet(settings?.hours), () => ({
      ...KIN_DEFAULT_QUIET_HOURS,
    }));
    // Whose profile the reader may change: the same check `updateProfile` runs.
    const editable = new Set<string>();
    for (const row of rows)
      if (
        reader !== undefined &&
        (reader.personId === row.personId ||
          (peopleManager && (yield* mayActOn(reader, orgId, row.personId).pipe(Effect.isSuccess))))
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
        chats_settle_after_hours AS "settleAfter", chat_opens_in AS "opensIn" FROM kin_people
      WHERE org_id = ${orgId} ORDER BY person_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.githubLogins")),
    );
    const login = new Map(logins.map((row) => [row.personId, row]));
    const withEdit = <A extends { readonly personId: string }>(profile: A) => {
      const own = login.get(profile.personId);
      const isReader = reader?.personId === profile.personId;
      return {
        ...profile,
        canEdit: editable.has(profile.personId),
        ...(editable.has(profile.personId)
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
    const now = yield* Clock.currentTimeMillis;
    const held = yield* sql<{ personId: string; open: number; late: number }>`SELECT
        owner_id AS "personId", COUNT(*) AS open,
        SUM(due_at IS NOT NULL AND due_at < ${now}) AS late
      FROM kin_records WHERE org_id = ${orgId} AND register_id = 'work' AND owner_kind = 'person'
        AND state NOT IN ('done', 'dropped')
      GROUP BY owner_id ORDER BY owner_id`.pipe(
      Effect.mapError(toPersistenceSqlError("KinPeople.load")),
    );
    const load = new Map(held.map((row) => [row.personId, row]));
    return {
      profiles: rows.map((profile) => ({
        ...withEdit(profile),
        load: {
          open: load.get(profile.personId)?.open ?? 0,
          late: load.get(profile.personId)?.late ?? 0,
        },
      })),
      ownerPersonId: identity.owner.personId,
      quietHours,
    };
  });
  /**
   * A person changes their own profile; the owner changes anyone's, a co-owner a member's. A new
   * picture is claimed from the caller's uploads before the write, and the old one is removed
   * after it commits.
   */
  const updateProfile = Effect.fn("KinPeople.updateProfile")(function* (
    session: AuthenticatedSession,
    input: KinPeopleUpdateProfileInput,
  ) {
    const people = yield* identity.resolve(session);
    const caller = people.find((p) => p.orgId === input.orgId);
    if (caller === undefined) return yield* missing;
    // Anyone edits their own; owner-level people and `people` holders edit whoever they may act on.
    if (caller.personId !== input.personId)
      yield* mayActOn(yield* managesPeople(session, input.orgId), input.orgId, input.personId);
    if (caller.personId !== input.personId && input.talkStyle !== undefined)
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "Only they can say how they like to be spoken to.",
      });
    if (caller.personId !== input.personId && input.quietHours !== undefined)
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "Only they can set their quiet hours.",
      });
    if (caller.personId !== input.personId && input.chatsSettleAfterHours !== undefined)
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "Only they can choose when their read chats settle.",
      });
    if (caller.personId !== input.personId && input.chatOpensIn !== undefined)
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "Only they can choose where what they open from a chat shows.",
      });
    const picture = input.picture;
    if (picture != null && picture.type !== "image")
      return yield* new KinChatError({
        reason: "invalid_state",
        message: "A picture is an image.",
      });
    const claimed =
      picture == null
        ? undefined
        : Option.isNone(store)
          ? yield* new KinChatError({ reason: "unavailable", message: "Pictures can't be saved." })
          : yield* store.value.claim([picture], sessionUploadOwner(session));
    const pictureId =
      picture === undefined ? undefined : picture === null ? null : claimed?.attachments[0]?.id;
    if (picture != null && pictureId === undefined)
      return yield* new KinChatError({
        reason: "invalid_state",
        message: "The picture didn't upload.",
      });
    const written = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const [before] = yield* sql<{ pictureId: string | null }>`
            SELECT avatar_attachment_id AS "pictureId" FROM kin_people
            WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.updateProfile")),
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
            sql`UPDATE kin_people SET ${sql.csv(set)}
              WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`,
          ).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(toPersistenceSqlError("KinPeople.updateProfile")),
          );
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
                  FROM kin_people
                  WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`.pipe(
                  Effect.mapError(toPersistenceSqlError("KinPeople.updateProfile")),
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
        Effect.mapError(sqlError("KinPeople.updateProfile")),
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
  const setOwnerName = Effect.fn("KinPeople.setOwnerName")(function* (
    session: AuthenticatedSession,
    input: KinPeopleSetOwnerNameInput,
  ) {
    const people = yield* identity.resolve(session);
    const owner = people.find(
      (p) => p.orgId === input.orgId && isOwnerHimself(identity.owner, p.personId),
    );
    if (owner === undefined)
      return yield* people.some((p) => p.orgId === input.orgId) ? denied : missing;
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE kin_people SET display_name = ${input.displayName}
            WHERE org_id = ${input.orgId} AND person_id = ${owner.personId}`.pipe(
            Effect.mapError(toPersistenceSqlError("KinPeople.setOwnerName")),
          );
          yield* refresh.touch(input.orgId, "people");
          return yield* person(input.orgId, owner.personId);
        }),
      )
      .pipe(Effect.mapError(sqlError("KinPeople.setOwnerName")));
  });
  return KinPeople.of({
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
export const layer = Layer.effect(KinPeople, make);
