import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthAccessWriteScope,
  AuthClientMetadataDeviceType,
  AuthAvalonChatScope,
  EnvironmentAuthorizationError,
  type AuthEnvironmentScope,
} from "./auth.ts";
import {
  AuthSessionId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { avalonEntityId } from "./avalonSchemas.ts";
import {
  AvalonAgentId,
  AvalonAttachment,
  AvalonChatError,
  AvalonOrgId,
  AvalonPerson,
  AvalonPersonAccess,
  AvalonPersonId,
  AvalonRoleTags,
  AvalonTrimmedText,
} from "./avalonChat.ts";
import { AvalonCountryCode, AvalonDaysOff, AvalonMonthNumber } from "./avalonFinance.ts";
import { AvalonCurrency, AvalonDay } from "./avalonMoney.ts";
import { TimeOfDay, TimeZone } from "./avalonTime.ts";
import {
  AvalonHandover,
  AvalonHandoverChangeInput,
  AvalonHandoverChangeResult,
  AvalonPersonHandover,
} from "./avalonHandovers.ts";
import { AvalonRecordRef } from "./avalonWork.ts";

export const AvalonInviteId = avalonEntityId("AvalonInviteId");
export type AvalonInviteId = typeof AvalonInviteId.Type;

/** Default invite lifetime; the owner can ask for between an hour and thirty days. */
export const AVALON_INVITE_DEFAULT_TTL_HOURS = 24 * 7;
const AVALON_INVITE_MAX_TTL_HOURS = 24 * 30;

/** GitHub usernames: alphanumeric or single hyphens, at most 39 characters. */
export const AvalonGithubLogin = AvalonTrimmedText.check(
  Schema.isMaxLength(39),
  Schema.makeFilter((value: string) => /^[A-Za-z0-9](?:-?[A-Za-z0-9])*$/.test(value), {
    expected: "a GitHub username",
  }),
);
export type AvalonGithubLogin = typeof AvalonGithubLogin.Type;

export const AvalonPeopleListInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonPeopleListInput = typeof AvalonPeopleListInput.Type;
/** The places a person sees beyond Chats and Tasks. Owner-level people see every place. */
export const AvalonPersonPlaceSwitches = Schema.Struct({
  clients: Schema.Boolean,
  /** Always true from a host where Files is everyone's; older apps still read it. */
  docs: Schema.Boolean,
  money: Schema.Boolean,
});
export type AvalonPersonPlaceSwitches = typeof AvalonPersonPlaceSwitches.Type;
/** A person's places, and the projects they lead as a label that opens nothing. */
export const AvalonPersonPlaces = Schema.Struct({
  personId: AvalonPersonId,
  ...AvalonPersonPlaceSwitches.fields,
});
export type AvalonPersonPlaces = typeof AvalonPersonPlaces.Type;

export const AvalonPeopleListResult = Schema.Struct({
  people: Schema.Array(AvalonPerson),
  // The people with a device that still opens Avalon; the rest need a new invite link.
  joined: Schema.Array(AvalonPersonId),
  // For a teammate: who an owner keeps them from messaging, so pickers leave them out. Absent
  // for the owner level and from an older host.
  apart: Schema.optional(Schema.Array(AvalonPersonId)),
  // Absent from a host older than places.
  places: Schema.optional(Schema.Array(AvalonPersonPlaces)),
  // Owners see who was removed and the level a new link restores. Absent from older hosts.
  removed: Schema.optional(
    Schema.Array(
      Schema.Struct({
        personId: AvalonPersonId,
        access: Schema.optional(Schema.Literals(["co_owner", "member"])),
      }),
    ),
  ),
  // What each teammate holds, for the owner level only. Absent for a teammate and from an older host.
  handovers: Schema.optional(Schema.Array(AvalonPersonHandover)),
});
export type AvalonPeopleListResult = typeof AvalonPeopleListResult.Type;

/**
 * How long a link, key or code made with `untilSeen` stands until the client says it arrived
 * (`avalon.people.received`): one whose answer was lost ends by itself, as a device link does.
 */
export const AVALON_UNSEEN_MINUTES = 10;

export const AvalonPeopleCreateInviteInput = Schema.Struct({
  orgId: AvalonOrgId,
  displayName: AvalonTrimmedText.check(Schema.isMaxLength(80)),
  // The person's handle in the org; derived from the display name when omitted.
  handle: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(40))),
  // Re-inviting someone who is already a person binds a new device to that person.
  personId: Schema.optional(AvalonPersonId),
  // Someone else who shares a removed person's name: a new person instead of the bring-back offer.
  newPerson: Schema.optional(Schema.Literal(true)),
  // What a new person sees once they join, chosen by the owner level; absent, the usual start.
  sees: Schema.optional(AvalonPersonPlaceSwitches),
  ttlHours: Schema.optional(
    PositiveInt.check(Schema.isLessThanOrEqualTo(AVALON_INVITE_MAX_TTL_HOURS)),
  ),
  // The client will say when the link arrived; ignored with `ttlHours`. Absent from older clients.
  untilSeen: Schema.optional(Schema.Literal(true)),
});
export type AvalonPeopleCreateInviteInput = typeof AvalonPeopleCreateInviteInput.Type;
export const AvalonPeopleCreateInviteResult = Schema.Struct({
  companyName: Schema.optional(AvalonTrimmedText),
  inviteId: AvalonInviteId,
  // Shown once, to the owner who created the invite. Never stored or logged.
  secret: TrimmedNonEmptyString,
  displayName: AvalonTrimmedText,
  handle: AvalonTrimmedText,
  /** When it ends once it has been received. */
  expiresAt: IsoDateTime,
  /** Present when the host waits for `avalon.people.received`: it ends then without one. */
  unseenUntil: Schema.optional(IsoDateTime),
});
export type AvalonPeopleCreateInviteResult = typeof AvalonPeopleCreateInviteResult.Type;

export const AvalonPeopleListInvitesResult = Schema.Struct({
  invites: Schema.Array(
    Schema.Struct({
      inviteId: AvalonInviteId,
      personId: Schema.NullOr(AvalonPersonId),
      displayName: AvalonTrimmedText,
      handle: AvalonTrimmedText,
      createdAt: IsoDateTime,
      expiresAt: IsoDateTime,
    }),
  ),
});
export type AvalonPeopleListInvitesResult = typeof AvalonPeopleListInvitesResult.Type;
export const AvalonPeopleRevokeInviteInput = Schema.Struct({
  orgId: AvalonOrgId,
  inviteId: AvalonInviteId,
});
export type AvalonPeopleRevokeInviteInput = typeof AvalonPeopleRevokeInviteInput.Type;

/** One of a person's devices: an auth session bound to them in one org. */
export const AvalonPersonDevice = Schema.Struct({
  sessionId: AuthSessionId,
  label: Schema.NullOr(AvalonTrimmedText),
  deviceType: Schema.NullOr(AvalonTrimmedText),
  boundAt: IsoDateTime,
  expiresAt: Schema.NullOr(IsoDateTime),
  revokedAt: Schema.NullOr(IsoDateTime),
  /** When it last opened a connection, which is not the same as last use. Absent from older hosts. */
  lastConnectedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  /** The device asking. Absent from older hosts. */
  current: Schema.optional(Schema.Boolean),
  /** The device whose link brought this one in; removing that device removes this one too. */
  linkedFrom: Schema.optional(Schema.NullOr(AuthSessionId)),
  /** The invite or link this device joined with. Absent from older hosts. */
  linkId: Schema.optional(Schema.NullOr(AvalonInviteId)),
  /** Whether the device asking may remove this one. Absent from older hosts. */
  removable: Schema.optional(Schema.Boolean),
  /** Live coding-agent keys made on this device; removing it ends them. Absent from older hosts. */
  keysMade: Schema.optional(NonNegativeInt),
  /** Unspent teammate join links sent from this device; removing or signing it out ends them. Absent from older hosts. */
  invitesMade: Schema.optional(NonNegativeInt),
  /** Signed out on purpose and kept out: it can't pair again until the owner lets it back in. */
  blocked: Schema.optional(Schema.Boolean),
  /**
   * When the sign-out keeping it out was made (epoch ms). Let back in names it, so a row shown
   * for one sign-out never lifts a later one. Absent for one made before hosts recorded it.
   */
  keptOutSince: Schema.optional(NonNegativeInt),
});
export type AvalonPersonDevice = typeof AvalonPersonDevice.Type;

export const AvalonPeopleListDevicesInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
});
export type AvalonPeopleListDevicesInput = typeof AvalonPeopleListDevicesInput.Type;
export const AvalonPeopleListDevicesResult = Schema.Struct({
  devices: Schema.Array(AvalonPersonDevice),
});
export type AvalonPeopleListDevicesResult = typeof AvalonPeopleListDevicesResult.Type;

export const AvalonPeopleRevokeDeviceInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  sessionId: AuthSessionId,
});
export type AvalonPeopleRevokeDeviceInput = typeof AvalonPeopleRevokeDeviceInput.Type;
export const AvalonPeopleRevokeDeviceResult = Schema.Struct({ revoked: Schema.Boolean });
export type AvalonPeopleRevokeDeviceResult = typeof AvalonPeopleRevokeDeviceResult.Type;

/**
 * An owner lets a device that was signed out on purpose pair again; it still has to pair.
 * `keptOutSince` is the row's own, as listed: absent when the row had none.
 */
export const AvalonPeopleLetDeviceBackInInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  sessionId: AuthSessionId,
  keptOutSince: Schema.optional(NonNegativeInt),
});
export type AvalonPeopleLetDeviceBackInInput = typeof AvalonPeopleLetDeviceBackInInput.Type;
export const AvalonPeopleLetDeviceBackInResult = Schema.Struct({ letBackIn: Schema.Boolean });
export type AvalonPeopleLetDeviceBackInResult = typeof AvalonPeopleLetDeviceBackInResult.Type;

/** A person links one more of their own devices: a link, good once, briefly. */
export const AvalonPeopleLinkDeviceInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonPeopleLinkDeviceInput = typeof AvalonPeopleLinkDeviceInput.Type;
export const AvalonPeopleLinkDeviceResult = Schema.Struct({
  /** Which link it is: the device that joins with it lists it as its `linkId`. */
  linkId: AvalonInviteId,
  /** The join link's secret, as `createInvite` gives it. */
  secret: TrimmedNonEmptyString,
  expiresAt: IsoDateTime,
});
export type AvalonPeopleLinkDeviceResult = typeof AvalonPeopleLinkDeviceResult.Type;
export const AVALON_DEVICE_LINK_TTL_MINUTES = 10;

/**
 * An owner-level person's own recovery code: shown once when made, kept only as a hash. It signs a
 * device in as them through their usual sign-in, once, then reads as used.
 */
export const AvalonRecoveryCodeInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonRecoveryCodeInput = typeof AvalonRecoveryCodeInput.Type;
export const AvalonRecoveryCodeMakeInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** The code replaces the old one only once the client says it arrived. Absent from older clients. */
  untilSeen: Schema.optional(Schema.Literal(true)),
});
export type AvalonRecoveryCodeMakeInput = typeof AvalonRecoveryCodeMakeInput.Type;
export const AvalonRecoveryCodeState = Schema.Struct({
  code: Schema.NullOr(Schema.Struct({ madeAt: IsoDateTime, usedAt: Schema.NullOr(IsoDateTime) })),
});
export type AvalonRecoveryCodeState = typeof AvalonRecoveryCodeState.Type;
export const AvalonRecoveryCodeMade = Schema.Struct({
  /** The code in readable groups; no other answer ever carries it. */
  code: TrimmedNonEmptyString,
  madeAt: IsoDateTime,
  /** Present when the host waits for `avalon.people.received`: the code never works without one. */
  unseenUntil: Schema.optional(IsoDateTime),
});
export type AvalonRecoveryCodeMade = typeof AvalonRecoveryCodeMade.Type;
/** Which shown-once thing reached the client that asked for it. Never the secret itself. */
export const AvalonPeopleReceivedInput = Schema.Struct({
  orgId: AvalonOrgId,
  what: Schema.Union([
    Schema.TaggedStruct("invite", { inviteId: AvalonInviteId }),
    Schema.TaggedStruct("key", { sessionId: AuthSessionId }),
    Schema.TaggedStruct("recoveryCode", { madeAt: IsoDateTime }),
  ]),
});
export type AvalonPeopleReceivedInput = typeof AvalonPeopleReceivedInput.Type;
/** False when it had already ended: what the client holds doesn't work. */
export const AvalonPeopleReceivedResult = Schema.Struct({ works: Schema.Boolean });
export type AvalonPeopleReceivedResult = typeof AvalonPeopleReceivedResult.Type;
export const AvalonRecoveryCodeRemoved = Schema.Struct({ removed: Schema.Boolean });
export type AvalonRecoveryCodeRemoved = typeof AvalonRecoveryCodeRemoved.Type;
/**
 * POSTed with no session. 200 answers with a one-time credential for the person's usual sign-in:
 * `pair` for the owner's pairing (`/pair#token=`), `invite` for a teammate's join link
 * (`/avalon/invite#`). 400 is every refusal alike; 429 means too many failed tries, try later.
 */
export const AVALON_RECOVERY_REDEEM_ROUTE = "/api/avalon/recovery/redeem";
export const AvalonRecoveryRedeemRequest = Schema.Struct({
  code: Schema.String.check(Schema.isMaxLength(128)),
  /**
   * 32 random bytes the recovering device made up and tells nobody but the host. Sent again with
   * the same code, they get its sign-in again if the answer never arrived. Absent from older clients.
   */
  attempt: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
});
export type AvalonRecoveryRedeemRequest = typeof AvalonRecoveryRedeemRequest.Type;
export const AvalonRecoveryRedeemResult = Schema.Struct({
  signIn: Schema.Literals(["pair", "invite"]),
  credential: TrimmedNonEmptyString,
});
export type AvalonRecoveryRedeemResult = typeof AvalonRecoveryRedeemResult.Type;

/** Signs a person out everywhere and cancels their unused invite links. They stay a person. */
export const AvalonPeopleRemoveAccessInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
});
export type AvalonPeopleRemoveAccessInput = typeof AvalonPeopleRemoveAccessInput.Type;

export const AvalonPeopleSetGithubLoginInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  githubLogin: Schema.NullOr(AvalonGithubLogin),
  confirm: Schema.optional(Schema.Literal(true)),
});
export type AvalonPeopleSetGithubLoginInput = typeof AvalonPeopleSetGithubLoginInput.Type;

/** Owners choose the level now or on return. The host sign-in keeps its reserved kind. */
export const AvalonPeopleSetAccessInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  access: Schema.Literals(["co_owner", "member"]),
});
export type AvalonPeopleSetAccessInput = typeof AvalonPeopleSetAccessInput.Type;

/** An owner switches what a teammate may see; a switch left out stays as it is. */
export const AvalonPeopleSetPlacesInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  clients: Schema.optional(Schema.Boolean),
  money: Schema.optional(Schema.Boolean),
});
export type AvalonPeopleSetPlacesInput = typeof AvalonPeopleSetPlacesInput.Type;

export const AvalonAccessMeInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonAccessMeInput = typeof AvalonAccessMeInput.Type;
/** The caller's own kind, which decides their dock and screens. */
export const AvalonAccessMeResult = Schema.Struct({
  personId: AvalonPersonId,
  access: AvalonPersonAccess,
  // Absent from a host older than places; an owner-level person's are all on.
  places: Schema.optional(AvalonPersonPlaceSwitches),
  /** Always empty now: older phones open places from it. */
  leads: Schema.optional(Schema.Array(AvalonRecordRef)),
  /**
   * The places this host refuses the caller, by the check Money refuses with; `docs` is never
   * refused now that Files is everyone's. Work is never refused to a caller this answers. Absent
   * from an older host.
   */
  refused: Schema.optional(Schema.Struct({ money: Schema.Boolean, docs: Schema.Boolean })),
  /** The company's home currency, which every member's forms start amounts in; absent from an older host. */
  homeCurrency: Schema.optional(AvalonCurrency),
  /** The company's country, ISO 3166 alpha-2, null for none; absent from an older host. */
  country: Schema.optional(Schema.NullOr(AvalonCountryCode)),
  /** The month the company's financial year starts in, 1 for January; absent from an older host. */
  financialYearStartMonth: Schema.optional(AvalonMonthNumber),
  /** The weekdays the company doesn't work, 0 for Sunday; absent for Saturday and Sunday, or from an older host. */
  daysOff: Schema.optional(AvalonDaysOff),
  /** Its next few holidays, which a form's next working day steps over; absent when there are none. */
  holidays: Schema.optional(Schema.Array(AvalonDay)),
  /** True while a company created new has no country chosen: nothing that records money is made until it is. */
  countryNeeded: Schema.optional(Schema.Boolean),
  /** The origin another device reaches this host at, for links and QR codes; absent when it has none or from an older host. */
  publicUrl: Schema.optional(Schema.String),
  /** What owners handed the caller; empty for the owner level, who holds all. Absent from an older host. */
  handovers: Schema.optional(Schema.Array(AvalonHandover)),
});
export type AvalonAccessMeResult = typeof AvalonAccessMeResult.Type;

export const AVALON_PROFILE_NAME_MAX = 80;
export const AVALON_PROFILE_SKILLS_MAX = 300;
export const AVALON_PROFILE_TALK_MAX = 200;
/** Days are 0 (Sunday) to 6; start and end are local times in the person's time zone. */
export const AvalonWorkHours = Schema.Struct({
  days: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
    Schema.isMaxLength(7),
  ),
  start: TimeOfDay,
  end: TimeOfDay,
});
export type AvalonWorkHours = typeof AvalonWorkHours.Type;
/** Local times in the person's zone with nothing unprompted; `from` after `to` spans midnight. */
export const AvalonPersonQuietHours = Schema.Struct({ from: TimeOfDay, to: TimeOfDay });
export type AvalonPersonQuietHours = typeof AvalonPersonQuietHours.Type;

/** Hours after a chat's newest message before a read chat moves under Settled; 0 settles at once. */
const AVALON_CHATS_SETTLE_AFTER_HOURS_CHOICES = [0, 6, 12, 24] as const;
export const AVALON_CHATS_SETTLE_AFTER_DEFAULT_HOURS = 12;
export const AvalonChatsSettleAfterHours = Schema.Literals(AVALON_CHATS_SETTLE_AFTER_HOURS_CHOICES);
export type AvalonChatsSettleAfterHours = typeof AvalonChatsSettleAfterHours.Type;

/** Where a record or file opened from a chat shows: beside the chat, or in its place. */
export const AvalonChatOpensIn = Schema.Literals(["side", "main"]);
export type AvalonChatOpensIn = typeof AvalonChatOpensIn.Type;

/** What the owner is called until they say their name (`AVALON_OWNER_DISPLAY_NAME`'s default). */
export const AVALON_OWNER_NAME_UNSET = "Owner";

/** Who someone is, in their own words. Everyone in the org reads it. */
export const AvalonPersonProfile = Schema.Struct({
  personId: AvalonPersonId,
  displayName: AvalonTrimmedText,
  handle: AvalonTrimmedText,
  // An attachment id; the host serves it to anyone in the org.
  pictureId: Schema.NullOr(TrimmedNonEmptyString),
  roleTags: AvalonRoleTags,
  skills: Schema.String,
  timeZone: Schema.NullOr(TimeZone),
  workHours: Schema.NullOr(AvalonWorkHours),
  /** How they like to be spoken to, in their own words; absent from older hosts. */
  talkStyle: Schema.optional(Schema.String),
  /** Their quiet hours; absent, none. */
  quietHours: Schema.optional(AvalonPersonQuietHours),
  /**
   * Hours after a chat's newest message before a read chat moves under Settled (0 settles at
   * once); absent, 12 hours. Only on their own profile.
   */
  chatsSettleAfterHours: Schema.optional(AvalonChatsSettleAfterHours),
  /** Where what they open from a chat shows; absent, beside it ("side"). Only on their own profile. */
  chatOpensIn: Schema.optional(AvalonChatOpensIn),
  /**
   * The day they are back, on their own calendar: shown on their profile so teammates and agents
   * can plan around it. Absent once the day has come, and from older hosts.
   */
  awayUntil: Schema.optional(AvalonDay),
  /**
   * Their first day away, only while it is still ahead: with it they are not away yet. Absent
   * once they are away, and from older hosts, whose leave always starts at once.
   */
  awayFrom: Schema.optional(AvalonDay),
  /** Their access was removed: kept so history still names them, never offered to message. */
  removed: Schema.optional(Schema.Literal(true)),
  /** The tasks they hold now, visible to owners. */
  load: Schema.optional(Schema.Struct({ open: NonNegativeInt, late: NonNegativeInt })),
  /** The reader may change this profile (the check `avalon.people.updateProfile` runs); absent from older hosts. */
  canEdit: Schema.optional(Schema.Boolean),
  /** Their GitHub username, null when none; only on a profile the reader may change. */
  githubLogin: Schema.optional(Schema.NullOr(AvalonTrimmedText)),
  githubLoginPending: Schema.optional(Schema.Literal(true)),
});
export type AvalonPersonProfile = typeof AvalonPersonProfile.Type;
export const AvalonPeopleProfilesResult = Schema.Struct({
  profiles: Schema.Array(AvalonPersonProfile),
  ownerPersonId: AvalonPersonId,
});
export type AvalonPeopleProfilesResult = typeof AvalonPeopleProfilesResult.Type;

/**
 * Omitted fields stay as they are. Anyone edits their own; the owner edits anyone's name and role
 * tags. `picture` is a fresh upload, or null to remove it.
 */
export const AvalonPeopleUpdateProfileInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  displayName: Schema.optional(
    AvalonTrimmedText.check(Schema.isMaxLength(AVALON_PROFILE_NAME_MAX)),
  ),
  roleTags: Schema.optional(AvalonRoleTags),
  skills: Schema.optional(Schema.String.check(Schema.isMaxLength(AVALON_PROFILE_SKILLS_MAX))),
  timeZone: Schema.optional(Schema.NullOr(TimeZone)),
  workHours: Schema.optional(Schema.NullOr(AvalonWorkHours)),
  talkStyle: Schema.optional(Schema.String.check(Schema.isMaxLength(AVALON_PROFILE_TALK_MAX))),
  /** Null is none. */
  quietHours: Schema.optional(Schema.NullOr(AvalonPersonQuietHours)),
  /** Only their own. */
  chatsSettleAfterHours: Schema.optional(AvalonChatsSettleAfterHours),
  /** Only their own. */
  chatOpensIn: Schema.optional(AvalonChatOpensIn),
  /**
   * The day they are back, on their calendar; null is "I'm back", or cancels a leave still ahead.
   * The owner level sets a teammate's.
   */
  awayUntil: Schema.optional(Schema.NullOr(AvalonDay)),
  /** Their first day away, sent with `awayUntil`; absent or null is from now. */
  awayFrom: Schema.optional(Schema.NullOr(AvalonDay)),
  picture: Schema.optional(Schema.NullOr(AvalonAttachment)),
});
export type AvalonPeopleUpdateProfileInput = typeof AvalonPeopleUpdateProfileInput.Type;

/** The agent every teammate may message, or null for none. Owner only. */
export const AvalonOrgSetTeamAgentInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: Schema.NullOr(AvalonAgentId),
});
export type AvalonOrgSetTeamAgentInput = typeof AvalonOrgSetTeamAgentInput.Type;
export const AvalonOrgSetTeamAgentResult = Schema.Struct({
  teamAgentId: Schema.NullOr(AvalonAgentId),
});
export type AvalonOrgSetTeamAgentResult = typeof AvalonOrgSetTeamAgentResult.Type;
/** An owner's own name, as agents address them and teammates see them. */
export const AvalonPeopleSetOwnerNameInput = Schema.Struct({
  orgId: AvalonOrgId,
  displayName: AvalonTrimmedText.check(Schema.isMaxLength(80)),
});
export type AvalonPeopleSetOwnerNameInput = typeof AvalonPeopleSetOwnerNameInput.Type;

/** POSTed to `/avalon/invites/accept` by a device with no session yet. The secret is never logged. */
export const AvalonInviteAcceptRequest = Schema.Struct({
  secret: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  label: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(80))),
  /** What kind of device is joining; the phone app when absent. */
  deviceType: Schema.optional(AuthClientMetadataDeviceType),
  /** True only when a signed-in teammate explicitly confirmed replacing their browser session. */
  replace: Schema.optional(Schema.Boolean),
});
export type AvalonInviteAcceptRequest = typeof AvalonInviteAcceptRequest.Type;
export const AvalonInviteAcceptResult = Schema.Struct({
  orgId: AvalonOrgId,
  person: AvalonPerson,
  sessionId: AuthSessionId,
  accessToken: TrimmedNonEmptyString,
  expiresAt: IsoDateTime,
});
export type AvalonInviteAcceptResult = typeof AvalonInviteAcceptResult.Type;
export const AVALON_INVITE_ACCEPT_ROUTE = "/avalon/invites/accept";
/** The same accept for a browser: under `/api` so the web app reaches it, answered with a cookie. The installed desktop app watches this address to learn that an invite was taken. */
export const AVALON_INVITE_BROWSER_ACCEPT_ROUTE = "/api/kin/invites/accept";
/** A URL scheme, such as `kin`, without the colon. */
export const AvalonAppScheme = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9+.-]{0,31}$/));
/**
 * GET with no session: the scheme of the app this host's teammates install, for the invite page
 * a phone's browser opens. The web build is shared with T3 Code, so only the host knows it.
 */
export const AVALON_INVITE_APP_ROUTE = "/api/avalon/invites/app";
export const AvalonInviteAppResult = Schema.Struct({
  appScheme: AvalonAppScheme,
  companyName: Schema.optional(AvalonTrimmedText),
});
export type AvalonInviteAppResult = typeof AvalonInviteAppResult.Type;

/**
 * POST with no session, before an invite is taken: whose it is. Only whoever holds the link can
 * ask, and hears two names. `digest` is the SHA-256 of the link's secret in hex, never the secret.
 */
export const AVALON_INVITE_LOOK_ROUTE = "/api/avalon/invites/look";
export const AvalonInviteLook = Schema.Struct({
  orgId: AvalonOrgId,
  inviteId: AvalonInviteId,
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type AvalonInviteLook = typeof AvalonInviteLook.Type;
export const AvalonInviteLookResult = Schema.Struct({
  companyName: Schema.optional(AvalonTrimmedText),
  /** Absent for someone's own link for another device, and one the host itself made. */
  inviterName: Schema.optional(AvalonTrimmedText),
});
export type AvalonInviteLookResult = typeof AvalonInviteLookResult.Type;

export const AVALON_PEOPLE_WS_METHODS = {
  peopleListInvites: "avalon.people.listInvites",
  peopleRevokeInvite: "avalon.people.revokeInvite",
  peopleList: "avalon.people.list",
  peopleCreateInvite: "avalon.people.createInvite",
  peopleListDevices: "avalon.people.listDevices",
  peopleRevokeDevice: "avalon.people.revokeDevice",
  peopleLetDeviceBackIn: "avalon.people.letDeviceBackIn",
  peopleLinkDevice: "avalon.people.linkDevice",
  peopleRecoveryCode: "avalon.people.recoveryCode",
  peopleMakeRecoveryCode: "avalon.people.makeRecoveryCode",
  peopleReceived: "avalon.people.received",
  peopleRemoveRecoveryCode: "avalon.people.removeRecoveryCode",
  peopleRemoveAccess: "avalon.people.removeAccess",
  peopleSetGithubLogin: "avalon.people.setGithubLogin",
  peopleSetAccess: "avalon.people.setAccess",
  peopleSetPlaces: "avalon.people.setPlaces",
  accessMe: "avalon.access.me",
  peopleProfiles: "avalon.people.profiles",
  peopleUpdateProfile: "avalon.people.updateProfile",
  orgSetTeamAgent: "avalon.org.setTeamAgent",
  peopleSetOwnerName: "avalon.people.setOwnerName",
  handoversGive: "avalon.handovers.give",
  handoversTakeBack: "avalon.handovers.takeBack",
} as const;

const AvalonPeopleError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonPeopleRpcs = [
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleListInvites, {
    payload: AvalonPeopleListInput,
    success: AvalonPeopleListInvitesResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleRevokeInvite, {
    payload: AvalonPeopleRevokeInviteInput,
    success: AvalonPeopleRevokeDeviceResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleList, {
    payload: AvalonPeopleListInput,
    success: AvalonPeopleListResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleCreateInvite, {
    payload: AvalonPeopleCreateInviteInput,
    success: AvalonPeopleCreateInviteResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleListDevices, {
    payload: AvalonPeopleListDevicesInput,
    success: AvalonPeopleListDevicesResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleRevokeDevice, {
    payload: AvalonPeopleRevokeDeviceInput,
    success: AvalonPeopleRevokeDeviceResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleLetDeviceBackIn, {
    payload: AvalonPeopleLetDeviceBackInInput,
    success: AvalonPeopleLetDeviceBackInResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleLinkDevice, {
    payload: AvalonPeopleLinkDeviceInput,
    success: AvalonPeopleLinkDeviceResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleRecoveryCode, {
    payload: AvalonRecoveryCodeInput,
    success: AvalonRecoveryCodeState,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleMakeRecoveryCode, {
    payload: AvalonRecoveryCodeMakeInput,
    success: AvalonRecoveryCodeMade,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleReceived, {
    payload: AvalonPeopleReceivedInput,
    success: AvalonPeopleReceivedResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleRemoveRecoveryCode, {
    payload: AvalonRecoveryCodeInput,
    success: AvalonRecoveryCodeRemoved,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleRemoveAccess, {
    payload: AvalonPeopleRemoveAccessInput,
    success: AvalonPeopleRevokeDeviceResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleSetGithubLogin, {
    payload: AvalonPeopleSetGithubLoginInput,
    success: AvalonPerson,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleSetAccess, {
    payload: AvalonPeopleSetAccessInput,
    success: AvalonPerson,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleSetPlaces, {
    payload: AvalonPeopleSetPlacesInput,
    success: AvalonPersonPlaces,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.accessMe, {
    payload: AvalonAccessMeInput,
    success: AvalonAccessMeResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleProfiles, {
    payload: AvalonPeopleListInput,
    success: AvalonPeopleProfilesResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleUpdateProfile, {
    payload: AvalonPeopleUpdateProfileInput,
    success: AvalonPersonProfile,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.orgSetTeamAgent, {
    payload: AvalonOrgSetTeamAgentInput,
    success: AvalonOrgSetTeamAgentResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.peopleSetOwnerName, {
    payload: AvalonPeopleSetOwnerNameInput,
    success: AvalonPerson,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.handoversGive, {
    payload: AvalonHandoverChangeInput,
    success: AvalonHandoverChangeResult,
    error: AvalonPeopleError,
  }),
  Rpc.make(AVALON_PEOPLE_WS_METHODS.handoversTakeBack, {
    payload: AvalonHandoverChangeInput,
    success: AvalonHandoverChangeResult,
    error: AvalonPeopleError,
  }),
] as const;

// Every Avalon method takes an Avalon session; who may call it is `AVALON_RPC_ACCESS`, from stored kinds.
export const AVALON_PEOPLE_RPC_SCOPES = {
  [AVALON_PEOPLE_WS_METHODS.peopleListInvites]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleRevokeInvite]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleList]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleCreateInvite]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleListDevices]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleRevokeDevice]: AuthAvalonChatScope,
  // Lifting a block lets a device sign in again: only a session that manages access.
  [AVALON_PEOPLE_WS_METHODS.peopleLetDeviceBackIn]: AuthAccessWriteScope,
  [AVALON_PEOPLE_WS_METHODS.peopleLinkDevice]: AuthAvalonChatScope,
  // The owner's own code also needs access:write, which the service checks as for his devices.
  [AVALON_PEOPLE_WS_METHODS.peopleRecoveryCode]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleMakeRecoveryCode]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleReceived]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleRemoveRecoveryCode]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleRemoveAccess]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleSetGithubLogin]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleSetAccess]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleSetPlaces]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.accessMe]: AuthAvalonChatScope,
  // Everyone in the org reads profiles; the service checks who may edit whose.
  [AVALON_PEOPLE_WS_METHODS.peopleProfiles]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.peopleUpdateProfile]: AuthAvalonChatScope,
  // The service lets only the owner set it.
  [AVALON_PEOPLE_WS_METHODS.orgSetTeamAgent]: AuthAvalonChatScope,
  // The owner names themself from their phone's chat session; the service checks ownership.
  [AVALON_PEOPLE_WS_METHODS.peopleSetOwnerName]: AuthAvalonChatScope,
  // As for the place switches: who may is the owner level, by `AVALON_RPC_ACCESS`.
  [AVALON_PEOPLE_WS_METHODS.handoversGive]: AuthAvalonChatScope,
  [AVALON_PEOPLE_WS_METHODS.handoversTakeBack]: AuthAvalonChatScope,
} as const satisfies Record<
  (typeof AVALON_PEOPLE_WS_METHODS)[keyof typeof AVALON_PEOPLE_WS_METHODS],
  AuthEnvironmentScope
>;

/**
 * Whether a URL's host reaches only the machine it runs on, so an invite link to it opens for no
 * one else: loopback names and addresses. A private, link-local, `.local` or tailnet address
 * reaches teammates on that network, so it isn't.
 */
export const avalonIsLocalOnlyHost = (hostname: string) => {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(host) ||
    /^::ffff:(?:127(?:\.\d{1,3}){3}|7f[0-9a-f]{2}:[0-9a-f]{1,4})$/.test(host)
  );
};
