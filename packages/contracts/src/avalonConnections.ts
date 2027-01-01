import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSendTry,
} from "./avalonChat.ts";
import {
  AvalonConnectionToolAudience,
  AvalonConnectionToolHold,
  AvalonConnectionToolMarks,
} from "./avalonDecisionModel.ts";
import { AvalonWaitsForOwner } from "./avalonCompanyFile.ts";

/**
 * Connections: an owner's sign-in to an outside service, reached by Avalon's server as an MCP client.
 * Only the owner reads or changes them; agents reach a connection's tools through Avalon's own
 * connection tools, and never see a credential.
 */
const AVALON_CONNECTION_PRESETS = [
  "github",
  "posthog",
  "sentry",
  "google",
  "zoho_books",
  "microsoft",
] as const;
export const AvalonConnectionPreset = Schema.Literals(AVALON_CONNECTION_PRESETS);
export type AvalonConnectionPreset = typeof AvalonConnectionPreset.Type;

/**
 * A ready service from the host's own list, such as `stripe`. An open id, so a service added later
 * never fails a phone's decode; its connection is stored with no preset and known by its address.
 */
export const AvalonReadyServiceId = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9_]{0,39}$/),
).pipe(Schema.brand("AvalonReadyServiceId"));
export type AvalonReadyServiceId = typeof AvalonReadyServiceId.Type;
const AvalonServiceId = Schema.Union([
  AvalonConnectionPreset,
  Schema.Literal("custom"),
  AvalonReadyServiceId,
]);

export const AvalonConnectionId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("AvalonConnectionId"),
);
export type AvalonConnectionId = typeof AvalonConnectionId.Type;

/**
 * `off`: never called. `read`: agents call it in owner-only turns. `ask`: a call runs only when
 * the owner taps Confirm on a card showing exactly what it sends.
 */
export const AvalonConnectionToolMode = Schema.Literals(["off", "read", "ask"]);
export type AvalonConnectionToolMode = typeof AvalonConnectionToolMode.Type;

/** `closed`: talks only to the vendor that holds the data. `open`: may reach anywhere. */
export const AvalonConnectionReach = Schema.Literals(["closed", "open"]);
export type AvalonConnectionReach = typeof AvalonConnectionReach.Type;

export const AvalonConnectionState = Schema.Literals([
  "active",
  "needs_sign_in",
  "needs_review",
  "error",
]);
export type AvalonConnectionState = typeof AvalonConnectionState.Type;

/**
 * What the Add sheet asks for. `org`: an optional organization to narrow to (Sentry).
 * `secretUrl`: a server address that is itself a password (Zoho), kept with the credentials.
 */
export const AvalonConnectionField = Schema.Literals(["url", "key", "org", "secretUrl"]);
export type AvalonConnectionField = typeof AvalonConnectionField.Type;

/** A service the owner can add, or one that can't be added yet (`available: false`). */
export const AvalonConnectionService = Schema.Struct({
  service: AvalonServiceId,
  label: Schema.String,
  /** One short line on what it is for; absent from servers before it. */
  purpose: Schema.optional(Schema.String),
  available: Schema.Boolean,
  /** One line on where to make the key, for key presets, or what signing in involves. */
  setup: Schema.NullOr(Schema.String),
  /** `key`: the owner pastes a key. `sign_in`: the owner signs in at the service. */
  connect: Schema.Literals(["key", "sign_in"]),
  fields: Schema.Array(AvalonConnectionField),
  /** Signing in needs the owner's own sign-in client first (Google), and none is saved yet. */
  needsSetup: Schema.Boolean,
});
export type AvalonConnectionService = typeof AvalonConnectionService.Type;

/** One address a mail account sends as: its own, or a Gmail "Send mail as" alias. */
export const AvalonMailAddress = Schema.Struct({
  address: Schema.String,
  name: Schema.NullOr(Schema.String),
  isDefault: Schema.Boolean,
});
export type AvalonMailAddress = typeof AvalonMailAddress.Type;

const AvalonConnectionPerson = Schema.Struct({ personId: AvalonPersonId, name: Schema.String });

export const AvalonConnection = Schema.Struct({
  connectionId: AvalonConnectionId,
  preset: Schema.NullOr(AvalonConnectionPreset),
  label: Schema.String,
  kind: Schema.Literals(["remote", "builtin"]),
  /** Null when the URL itself is a secret. */
  url: Schema.NullOr(Schema.String),
  urlHost: Schema.String,
  auth: Schema.Literals(["none", "key", "oauth"]),
  reach: AvalonConnectionReach,
  /** Company remote connections only: false restricts the whole connection to owner-level asks. */
  teammatesAllowed: Schema.optional(Schema.Boolean),
  /** Not open to everyone: the teammate who connected it, who uses it besides the owners. */
  openTo: Schema.optionalKey(AvalonConnectionPerson),
  /** Who asked for it to be open to everyone, while no owner has answered. */
  openAskedBy: Schema.optionalKey(AvalonConnectionPerson),
  /** An owner allowed it to reach its address inside their own network. */
  reachesInside: Schema.optionalKey(Schema.Literal(true)),
  state: AvalonConnectionState,
  /** The owner paused it: agents can't reach it, and nothing else about it changes. */
  paused: Schema.Boolean,
  accountLabel: Schema.NullOr(Schema.String),
  protocolVersion: Schema.NullOr(Schema.String),
  /** The server's instructions as last listed, and as the owner last accepted them. */
  instructions: Schema.NullOr(Schema.String),
  instructionsDigest: Schema.NullOr(Schema.String),
  acceptedInstructions: Schema.NullOr(Schema.String),
  /** Tools whose pinned definition changed since the owner accepted it. */
  changedTools: NonNegativeInt,
  readTools: NonNegativeInt,
  createdAt: NonNegativeInt,
  updatedAt: NonNegativeInt,
  listedAt: Schema.NullOr(NonNegativeInt),
  lastOkAt: Schema.NullOr(NonNegativeInt),
  lastError: Schema.NullOr(Schema.String),
  /** Signed in before Avalon asked to send: sending needs one more sign-in. */
  needsSignInToSend: Schema.optional(Schema.Boolean),
  /** The owner's one line on what this account is for, which agents see. */
  note: Schema.optional(Schema.NullOr(Schema.String)),
  /** A mail account's From addresses: its own and its aliases. */
  sendAs: Schema.optional(Schema.Array(AvalonMailAddress)),
});
export type AvalonConnection = typeof AvalonConnection.Type;

/** The pinned parts of a tool's definition, as the server listed them. */
export const AvalonConnectionToolDefinition = Schema.Struct({
  name: Schema.String,
  title: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  inputSchema: Schema.Unknown,
  annotations: Schema.NullOr(Schema.Unknown),
});
export type AvalonConnectionToolDefinition = typeof AvalonConnectionToolDefinition.Type;

export const AvalonConnectionTool = Schema.Struct({
  connectionId: AvalonConnectionId,
  name: Schema.String,
  definition: AvalonConnectionToolDefinition,
  /** What the owner last accepted; differs from `definition` when `changed`. Null for a new tool. */
  accepted: Schema.NullOr(AvalonConnectionToolDefinition),
  /** What accepting it binds to: a later change needs a new look. */
  pinDigest: Schema.String,
  mode: AvalonConnectionToolMode,
  suggestedMode: AvalonConnectionToolMode,
  /** It sends something out of the company: only `off` or `ask`, never run without asking. */
  alwaysAsk: Schema.optional(Schema.Boolean),
  /** Danger marks decided on connect or definition change; owner marks stick. */
  marks: Schema.optional(AvalonConnectionToolMarks),
  /** Set while each call waits for a tap that no owner-level person chose; absent otherwise. */
  hold: Schema.optional(AvalonConnectionToolHold),
  /** Who may ask an agent to run this tool on a company connection. */
  audience: Schema.optional(AvalonConnectionToolAudience),
  /** True when the owner level explicitly set `audience` (survives vendor rewording). */
  audienceOwnerSet: Schema.optional(Schema.Boolean),
  openWorld: Schema.Boolean,
  changed: Schema.Boolean,
  firstSeenAt: NonNegativeInt,
  changedAt: Schema.NullOr(NonNegativeInt),
  acceptedAt: Schema.NullOr(NonNegativeInt),
  removedAt: Schema.NullOr(NonNegativeInt),
});
export type AvalonConnectionTool = typeof AvalonConnectionTool.Type;

export const AvalonConnectionCallStatus = Schema.Literals([
  "ok",
  "error",
  "refused",
  "awaiting_approval",
  "offered",
]);
export type AvalonConnectionCallStatus = typeof AvalonConnectionCallStatus.Type;

/** One thing an agent asked of a connection. Holds no result. */
export const AvalonConnectionCall = Schema.Struct({
  callId: Schema.String,
  connectionId: Schema.NullOr(AvalonConnectionId),
  /** The tool, or for an offer the service the agent asked to connect. */
  toolName: Schema.String,
  agentId: Schema.String,
  /** The agent's name as the org knows it; null for an agent no longer on record. */
  agentName: Schema.NullOr(Schema.String),
  wakeupId: Schema.String,
  mode: Schema.NullOr(AvalonConnectionToolMode),
  /** The arguments as sent, cut at 8 KB. */
  args: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
  status: AvalonConnectionCallStatus,
  refusedReason: Schema.NullOr(Schema.String),
  resultChars: Schema.NullOr(NonNegativeInt),
  resultBytes: Schema.NullOr(NonNegativeInt),
  durationMs: Schema.NullOr(NonNegativeInt),
  createdAt: NonNegativeInt,
});
export type AvalonConnectionCall = typeof AvalonConnectionCall.Type;

export const AvalonConnectionsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonConnectionsInput = typeof AvalonConnectionsInput.Type;
/**
 * A person's own mailbox as the owner level sees it: whose, and which address. Never what is in
 * it; the owner level may disconnect it, never read or send from it.
 */
export const AvalonPersonMailbox = Schema.Struct({
  personId: AvalonPersonId,
  connectionId: AvalonConnectionId,
  account: Schema.NullOr(Schema.String),
  state: AvalonConnectionState,
  /** Signed in without what sending needs: it shows "Sign in again", as a lapsed sign-in does. */
  needsSignInToSend: Schema.optional(Schema.Boolean),
});
export type AvalonPersonMailbox = typeof AvalonPersonMailbox.Type;

/**
 * A connection a person added for themselves, with a key or none. Their own agent uses it only in
 * their own chat with it; anyone else sees just this, never the key.
 */
export const AvalonOwnKeyConnection = Schema.Struct({
  connectionId: AvalonConnectionId,
  label: Schema.String,
  preset: Schema.NullOr(AvalonConnectionPreset),
  /** The vendor's host, such as `mcp.shipbob.com`. */
  host: Schema.String,
  /** Signs in with a key, which its person can replace. */
  keyed: Schema.Boolean,
  state: AvalonConnectionState,
});
export type AvalonOwnKeyConnection = typeof AvalonOwnKeyConnection.Type;
/** One person's own connection as the owner level sees it: whose and which. */
export const AvalonPersonKeyConnection = Schema.Struct({
  personId: AvalonPersonId,
  ...AvalonOwnKeyConnection.fields,
});
export type AvalonPersonKeyConnection = typeof AvalonPersonKeyConnection.Type;

export const AvalonConnectionsView = Schema.Struct({
  orgId: AvalonOrgId,
  connections: Schema.Array(AvalonConnection),
  services: Schema.Array(AvalonConnectionService),
  /** Ready services not connected yet, apart from `services` so an older app can still read that. */
  moreServices: Schema.optional(Schema.Array(AvalonConnectionService)),
  /** Where a service sends the browser back after sign-in; pasted into Google's client setup. */
  signInAddress: Schema.String,
  /** Each person's own mailbox; absent from servers before own mailboxes. */
  mailboxes: Schema.optional(Schema.Array(AvalonPersonMailbox)),
  /** Each person's own connections; absent from servers before them. */
  theirs: Schema.optional(Schema.Array(AvalonPersonKeyConnection)),
});
export type AvalonConnectionsView = typeof AvalonConnectionsView.Type;

/** One of a person's own mailboxes, as they see it. */
export const AvalonOwnMailbox = Schema.Struct({
  connectionId: AvalonConnectionId,
  preset: Schema.NullOr(AvalonConnectionPreset),
  account: Schema.NullOr(Schema.String),
  state: AvalonConnectionState,
  /** Signed in without what sending needs: it shows "Sign in again", as a lapsed sign-in does. */
  needsSignInToSend: Schema.optional(Schema.Boolean),
});
export type AvalonOwnMailbox = typeof AvalonOwnMailbox.Type;

/**
 * Settings › Connections › Your own mail, for anyone: their own mailboxes, and the mail services
 * they may sign in with (only those the owner has set up).
 */
export const AvalonMyMailbox = Schema.Struct({
  orgId: AvalonOrgId,
  /** The oldest-connected own mailbox, or null: what a build from before several reads. */
  mailbox: Schema.NullOr(AvalonOwnMailbox),
  /** Every own mailbox, oldest first; absent from servers before several. */
  mailboxes: Schema.optional(Schema.Array(AvalonOwnMailbox)),
  services: Schema.Array(
    Schema.Struct({ service: AvalonConnectionPreset, label: Schema.String, ready: Schema.Boolean }),
  ),
  /** An agent can be told which new mail in them to speak of; absent from servers before it. */
  hearsNewMail: Schema.optional(Schema.Boolean),
  /** Where a service sends the browser back after sign-in. */
  signInAddress: Schema.String,
  /** Their own connections, oldest first; absent from servers before them. */
  keyConnections: Schema.optional(Schema.Array(AvalonOwnKeyConnection)),
  /** The services they may add as their own. */
  keyServices: Schema.optional(Schema.Array(AvalonConnectionService)),
  /** Ready services they may add as their own, apart from `keyServices` for older apps. */
  moreServices: Schema.optional(Schema.Array(AvalonConnectionService)),
});
export type AvalonMyMailbox = typeof AvalonMyMailbox.Type;

export const AvalonConnectionRef = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
});
export type AvalonConnectionRef = typeof AvalonConnectionRef.Type;
/**
 * Moves a connected mailbox, keeping its sign-in: a company one to the caller's own (`mine`), or
 * the caller's own to the company's. The owner level's alone, and only ever the caller's own.
 */
export const AvalonMailboxMoveInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  to: Schema.Literals(["mine", "company"]),
});
export type AvalonMailboxMoveInput = typeof AvalonMailboxMoveInput.Type;
export const AvalonConnectionDetail = Schema.Struct({
  connection: AvalonConnection,
  tools: Schema.Array(AvalonConnectionTool),
  /**
   * `setToolModes` changed nothing: these tools' marks named no digest, or not the current
   * `pinDigest`. `tools` holds their current definitions to show before marking again.
   */
  refused: Schema.optional(Schema.Array(Schema.String)),
  ...AvalonWaitsForOwner,
});
export type AvalonConnectionDetail = typeof AvalonConnectionDetail.Type;

/** A key or token, redacted from the moment it is decoded; never sent back. */
export const AvalonConnectionKey = Schema.RedactedFromValue(
  Schema.String.check(Schema.isMinLength(1)),
);
const HeaderName = Schema.String.check(Schema.isPattern(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/));

export const AvalonConnectionAddInput = Schema.Struct({
  orgId: AvalonOrgId,
  service: AvalonServiceId,
  label: Schema.optional(TrimmedNonEmptyString),
  /** Custom only: the server's https URL. */
  url: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2048))),
  /** Custom only: `none`, or `key` sent in `header` (default `Authorization: Bearer`). */
  auth: Schema.optional(Schema.Literals(["none", "key"])),
  header: Schema.optional(HeaderName),
  key: Schema.optional(AvalonConnectionKey),
  /** An owner's Allow: the host `AvalonChatError.insideHost` named, for this connection alone. */
  allowInside: Schema.optional(Schema.String.check(Schema.isMaxLength(253))),
});
export type AvalonConnectionAddInput = typeof AvalonConnectionAddInput.Type;

export const AvalonConnectionSetKeyInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  key: AvalonConnectionKey,
});
export type AvalonConnectionSetKeyInput = typeof AvalonConnectionSetKeyInput.Type;

export const AvalonConnectionSetToolModesInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  /**
   * `digest`: the `pinDigest` shown. Any mark but `off` needs it, and the current one; a tool
   * never accepted is accepted as shown. Otherwise nothing changes (`refused`).
   */
  modes: Schema.Array(
    Schema.Struct({
      tool: Schema.String,
      mode: AvalonConnectionToolMode,
      digest: Schema.optional(Schema.String),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
});
export type AvalonConnectionSetToolModesInput = typeof AvalonConnectionSetToolModesInput.Type;

export const AvalonConnectionSetToolAudienceInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  tool: Schema.String,
  audience: AvalonConnectionToolAudience,
  digest: Schema.optional(Schema.String),
});
export type AvalonConnectionSetToolAudienceInput = typeof AvalonConnectionSetToolAudienceInput.Type;

export const AvalonConnectionSetTeammatesAllowedInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  teammatesAllowed: Schema.Boolean,
});
export type AvalonConnectionSetTeammatesAllowedInput =
  typeof AvalonConnectionSetTeammatesAllowedInput.Type;

export const AvalonConnectionAcceptInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  /** Each changed tool to accept, with the `pinDigest` the owner was shown. */
  tools: Schema.Array(Schema.Struct({ tool: Schema.String, digest: Schema.String })).check(
    Schema.isMaxLength(500),
  ),
  /** The changed instructions' `instructionsDigest` as shown, to accept them too. */
  instructionsDigest: Schema.optional(Schema.String),
});
export type AvalonConnectionAcceptInput = typeof AvalonConnectionAcceptInput.Type;

/** Renames, notes or pauses a connection; a field left out stays as it is, `note: null` clears. */
export const AvalonConnectionUpdateInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  label: Schema.optional(TrimmedNonEmptyString),
  note: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(200)))),
  paused: Schema.optional(Schema.Boolean),
});
export type AvalonConnectionUpdateInput = typeof AvalonConnectionUpdateInput.Type;

export const AvalonConnectionSetReachInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: AvalonConnectionId,
  reach: AvalonConnectionReach,
});
export type AvalonConnectionSetReachInput = typeof AvalonConnectionSetReachInput.Type;

export const AvalonConnectionCallsInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: Schema.optional(AvalonConnectionId),
  /** The `next` of the page before. */
  before: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
});
export type AvalonConnectionCallsInput = typeof AvalonConnectionCallsInput.Type;
export const AvalonConnectionCalls = Schema.Struct({
  calls: Schema.Array(AvalonConnectionCall),
  next: Schema.NullOr(Schema.String),
});
export type AvalonConnectionCalls = typeof AvalonConnectionCalls.Type;

/** Where the sign-in page hands the result back: the browser that opened it, or the app. */
export const AvalonConnectionSignInReturn = Schema.Literals([
  "web",
  "app",
  "app-dev",
  "app-preview",
  "t3-app",
  "t3-app-dev",
  "t3-app-preview",
]);
export type AvalonConnectionSignInReturn = typeof AvalonConnectionSignInReturn.Type;

/**
 * Every phone app scheme, of the Avalon build and of the unbranded app, and the return value that
 * sends a sign-in back to it. The return page redirects only to these. Builds before the
 * unbranded values existed send `app` whatever their scheme, so `app` stays Avalon's.
 */
export const AVALON_SIGN_IN_RETURN_BY_SCHEME = {
  kin: "app",
  "kin-dev": "app-dev",
  "kin-preview": "app-preview",
  t3code: "t3-app",
  "t3code-dev": "t3-app-dev",
  "t3code-preview": "t3-app-preview",
} as const satisfies Record<string, Exclude<AvalonConnectionSignInReturn, "web">>;

/**
 * Where the return page hands the store app's sign-in back on iOS: an https address the app
 * claims by its associated domain, so no other app can take the code as it could a scheme.
 */
export const AVALON_SIGN_IN_APP_RETURN_URL = "https://app.avalonflow.app/kin-oauth";

/** Starts a sign-in: for a new connection (`service`), or again for one (`connectionId`). */
export const AvalonConnectionSignInStartInput = Schema.Struct({
  orgId: AvalonOrgId,
  service: Schema.optional(Schema.Union([AvalonConnectionPreset, AvalonReadyServiceId])),
  connectionId: Schema.optional(AvalonConnectionId),
  label: Schema.optional(TrimmedNonEmptyString),
  org: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isPattern(/^[\w.-]{1,100}(\/[\w.-]{1,100})?$/)),
  ),
  secretUrl: Schema.optional(AvalonConnectionKey),
  /** This account's own client, where its service's `accountClient` allows one. */
  client: Schema.optional(
    Schema.Struct({
      clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
      clientSecret: Schema.optional(AvalonConnectionKey),
    }),
  ),
  returnTo: AvalonConnectionSignInReturn,
});
export type AvalonConnectionSignInStartInput = typeof AvalonConnectionSignInStartInput.Type;
/** Signs in to the caller's own mailbox: a mail service only, one per person. */
export const AvalonMyMailboxSignInStartInput = Schema.Struct({
  orgId: AvalonOrgId,
  service: AvalonConnectionPreset,
  returnTo: AvalonConnectionSignInReturn,
  /** Sign in again to this own mailbox. */
  connectionId: Schema.optional(AvalonConnectionId),
  /** Connect another own mailbox. With neither, the oldest one's sign-in again, or a first one. */
  another: Schema.optional(Schema.Boolean),
});
export type AvalonMyMailboxSignInStartInput = typeof AvalonMyMailboxSignInStartInput.Type;
/** Disconnects this own mailbox; without an id, the oldest (`AvalonMyMailbox.mailbox`). */
export const AvalonMyMailboxRemoveInput = Schema.Struct({
  orgId: AvalonOrgId,
  connectionId: Schema.optional(AvalonConnectionId),
});
export type AvalonMyMailboxRemoveInput = typeof AvalonMyMailboxRemoveInput.Type;

export const AvalonConnectionSignInStart = Schema.Struct({
  signInId: Schema.String,
  /** The service's sign-in page, opened in the device's browser. */
  authorizationUrl: Schema.String,
  /** The host that page is on, shown before opening it. */
  host: Schema.String,
  expiresAt: NonNegativeInt,
});
export type AvalonConnectionSignInStart = typeof AvalonConnectionSignInStart.Type;

/** The address the service sent the browser back to, or just its query. */
export const AvalonConnectionSignInFinishInput = Schema.Struct({
  orgId: AvalonOrgId,
  response: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16_384)),
});
export type AvalonConnectionSignInFinishInput = typeof AvalonConnectionSignInFinishInput.Type;

/**
 * The services signed in to through a client the owner made there, and the one rule for what he
 * pastes, read by the host and both apps. `accountClient`: one account may sign in with a client of
 * its own, for a Workspace that keeps its client to itself. Microsoft can't: Avalon signs in at its
 * `common` endpoint, which an app kept to one organization is refused (AADSTS50194).
 */
const AVALON_OWNER_CLIENT_SERVICES = ["google", "microsoft"] as const;
export type AvalonOwnerClientService = (typeof AVALON_OWNER_CLIENT_SERVICES)[number];
export const AVALON_SIGN_IN_CLIENTS: Readonly<
  Record<
    AvalonOwnerClientService,
    {
      readonly clientId: RegExp;
      readonly notClientId: string;
      readonly secret: "required" | "optional";
      readonly accountClient: boolean;
    }
  >
> = {
  google: {
    clientId: /^[\w.-]+\.apps\.googleusercontent\.com$/,
    notClientId: "The client ID ends in .apps.googleusercontent.com.",
    secret: "required",
    accountClient: true,
  },
  microsoft: {
    clientId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    notClientId: "The application ID looks like 00000000-0000-0000-0000-000000000000.",
    secret: "optional",
    accountClient: false,
  },
};
export const avalonIsOwnerClientService = (service: string): service is AvalonOwnerClientService =>
  (AVALON_OWNER_CLIENT_SERVICES as ReadonlyArray<string>).includes(service);

/** The owner's own sign-in client for a service; `null` forgets it. */
export const AvalonConnectionSetSignInClientInput = Schema.Struct({
  orgId: AvalonOrgId,
  service: Schema.Literals(AVALON_OWNER_CLIENT_SERVICES),
  client: Schema.NullOr(
    Schema.Struct({
      clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
      clientSecret: Schema.optional(AvalonConnectionKey),
    }),
  ),
});
export type AvalonConnectionSetSignInClientInput = typeof AvalonConnectionSetSignInClientInput.Type;

/** The owner picks another From on a send card before Confirm: one of `send.fromChoices`. */
export const AvalonConnectionSetSendFromInput = Schema.Struct({
  orgId: AvalonOrgId,
  widgetId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** The card revision the owner saw; a card that changed since is refused. */
  revision: NonNegativeInt,
  choice: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
});
export type AvalonConnectionSetSendFromInput = typeof AvalonConnectionSetSendFromInput.Type;
export const AvalonConnectionSetSendFrom = Schema.Struct({ revision: NonNegativeInt });
export type AvalonConnectionSetSendFrom = typeof AvalonConnectionSetSendFrom.Type;

/**
 * A person's own words on an unanswered mail card, sent in the same step: the card is replaced by
 * one with exactly this mail, confirmed as an ordinary Confirm is. Attachments stay as drawn.
 */
export const AvalonConnectionSendEditedInput = Schema.Struct({
  orgId: AvalonOrgId,
  widgetId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** The card revision the person edited; a card that changed since is refused. */
  revision: NonNegativeInt,
  /** One per press: a retry of the same press answers as the first did. */
  clientActionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  to: Schema.Array(Schema.String.check(Schema.isMaxLength(320))),
  cc: Schema.Array(Schema.String.check(Schema.isMaxLength(320))),
  subject: Schema.String,
  body: Schema.String,
  /** The try the person checked the sent mail for: the card's or the refusal's `mayHaveGone`. */
  checkedSent: Schema.optional(AvalonSendTry),
});
export type AvalonConnectionSendEditedInput = typeof AvalonConnectionSendEditedInput.Type;
/** The card that now carries the mail and its outcome. */
export const AvalonConnectionSendEdited = Schema.Struct({
  widgetId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type AvalonConnectionSendEdited = typeof AvalonConnectionSendEdited.Type;

/**
 * A person's own words kept on an unanswered mail card without sending: the card shows them and
 * its Confirm sends them. `edit: null` puts the agent's draft back.
 */
export const AvalonConnectionSaveEditedInput = Schema.Struct({
  orgId: AvalonOrgId,
  widgetId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  /** The card revision the person edited; a card that changed since is refused. */
  revision: NonNegativeInt,
  edit: Schema.NullOr(
    Schema.Struct({
      to: Schema.Array(Schema.String.check(Schema.isMaxLength(320))),
      cc: Schema.Array(Schema.String.check(Schema.isMaxLength(320))),
      subject: Schema.String,
      body: Schema.String,
    }),
  ),
});
export type AvalonConnectionSaveEditedInput = typeof AvalonConnectionSaveEditedInput.Type;
export const AvalonConnectionSaveEdited = Schema.Struct({ revision: NonNegativeInt });
export type AvalonConnectionSaveEdited = typeof AvalonConnectionSaveEdited.Type;

/**
 * GitHub as the owner's own login on the host: `gh` and git act as him, and T3 uses the same
 * token. One account at a time; another account means Disconnect, then Connect.
 */
export const AvalonGitHubAccount = Schema.Struct({
  login: Schema.String,
  /** Organizations this login can reach, as GitHub lists them to the GitHub CLI. */
  orgs: Schema.Array(Schema.String),
  scopes: Schema.Array(Schema.String),
  /** Why this login doesn't work now, in plain words; null when it does. */
  problem: Schema.NullOr(Schema.String),
});
export type AvalonGitHubAccount = typeof AvalonGitHubAccount.Type;

/** A sign-in waiting for the owner: the code to enter at `url`, until `expiresAt`. */
export const AvalonGitHubSignIn = Schema.Struct({
  code: Schema.String,
  url: Schema.String,
  expiresAt: NonNegativeInt,
});
export type AvalonGitHubSignIn = typeof AvalonGitHubSignIn.Type;

/** What Avalon watches on GitHub with the owner's login, and how the last look went. */
export const AvalonGitHubWatch = Schema.Struct({
  repos: NonNegativeInt,
  /** When Avalon last asked GitHub what changed; null before the first time. */
  checkedAt: Schema.NullOr(NonNegativeInt),
  /** Pieces of work GitHub started for an agent since midnight on the owner's clock. */
  handledToday: NonNegativeInt,
  /** Why the last look failed and how to fix it, in plain words; null when it worked. */
  problem: Schema.NullOr(Schema.String),
  /** Watched repos whose default branch Avalon's App could change; an older server sends none. */
  open: Schema.optional(NonNegativeInt),
});
export type AvalonGitHubWatch = typeof AvalonGitHubWatch.Type;

/** Why Avalon can't tell, or can't change, a repo's protection. */
export const AvalonGitHubGuardProblem = Schema.Literals([
  "no_admin",
  "plan",
  "no_access",
  "no_branch",
  "unreachable",
  "not_avalon",
  "refused",
]);
export type AvalonGitHubGuardProblem = typeof AvalonGitHubGuardProblem.Type;

/**
 * Whether Avalon's GitHub App can change a watched repo's default branch, as the last repo refresh
 * read it with the owner's login. `byAvalon`: the protection is the ruleset Avalon made, the only one it
 * removes.
 */
export const AvalonGitHubBranchGuard = Schema.Struct({
  state: Schema.Literals(["protected", "open", "unknown"]),
  branch: Schema.String,
  byAvalon: Schema.Boolean,
  /** Why it is unknown. */
  problem: Schema.optional(AvalonGitHubGuardProblem),
  /**
   * With `open`: GitHub wants an approving review first, which doesn't stop Avalon's App merging once
   * someone approves. A flag rather than a state, so a phone older than the server still reads it.
   */
  needsReview: Schema.optional(Schema.Boolean),
});
export type AvalonGitHubBranchGuard = typeof AvalonGitHubBranchGuard.Type;

/** One command an agent ran as the owner's own login with `avalon-as-owner`, secrets taken out. */
export const AvalonGitHubOwnerUse = Schema.Struct({
  at: NonNegativeInt,
  agent: Schema.NullOr(Schema.String),
  repo: Schema.NullOr(Schema.String),
  command: Schema.String,
});
export type AvalonGitHubOwnerUse = typeof AvalonGitHubOwnerUse.Type;

/** One GitHub account with watched repos, and where Avalon's App stands on it. */
export const AvalonGitHubAppAccount = Schema.Struct({
  account: TrimmedNonEmptyString,
  organisation: Schema.Boolean,
  watched: NonNegativeInt,
  /** Watched repos of this account the App reaches. */
  covered: NonNegativeInt,
  installation: Schema.Literals(["all", "selected", "none", "suspended"]),
  /** The installation's page on GitHub, where its repos are picked or it is unsuspended. */
  settingsUrl: Schema.NullOr(Schema.String),
  /** GitHub's install page for this account, when there is no installation. */
  installUrl: Schema.NullOr(Schema.String),
  /** Whether the connected login may change the App here: null when GitHub didn't say. */
  canManage: Schema.NullOr(Schema.Boolean),
  /** False when the App is private to another account, so GitHub can't install it here. */
  installable: Schema.Boolean,
  /** Repos of this account the App reaches that Avalon doesn't watch, such as the memory repo. */
  elsewhere: Schema.optional(NonNegativeInt),
});
export type AvalonGitHubAppAccount = typeof AvalonGitHubAppAccount.Type;

/**
 * Whether GitHub tells Avalon at once, through the App's webhook: `on` (set, every event Avalon needs
 * ticked), `events` (set, some unticked), `address` (Avalon has no public address), or `error`
 * (GitHub refused or couldn't be reached). Avalon's poll goes on in every state.
 */
export const AvalonGitHubInstant = Schema.Struct({
  state: Schema.Literals(["on", "events", "address", "error"]),
  /** Event names still to tick on GitHub, as GitHub's page words them ("Pull request", "Issue comment", ...). */
  missing: Schema.Array(Schema.String),
  /** The App's "Permissions & events" page on GitHub, for the owner. */
  settingsUrl: Schema.NullOr(Schema.String),
  /** When GitHub last delivered and whether Avalon accepted it, from GET /app/hook/deliveries; null when never or unknown. */
  last: Schema.NullOr(Schema.Struct({ at: Schema.String, ok: Schema.Boolean })),
  /** With `error`: the App's webhook sends its events to an address that isn't Avalon's, left as it is. */
  elsewhere: Schema.optional(Schema.Boolean),
});
export type AvalonGitHubInstant = typeof AvalonGitHubInstant.Type;

/** Who agents act as on GitHub: Avalon's GitHub App where it is installed, else the owner. */
export const AvalonGitHubAgents = Schema.Struct({
  as: Schema.Literals(["app", "owner"]),
  /** The App's name and bot login on GitHub, and where to install it on more repos, while it works. */
  appName: Schema.optional(Schema.String),
  botLogin: Schema.optional(Schema.String),
  installUrl: Schema.optional(Schema.String),
  /** Why an App set up on this computer isn't working, in plain words. */
  problem: Schema.NullOr(Schema.String),
  /** Watched repos, and how many of them the App is installed on. */
  watched: NonNegativeInt,
  installed: NonNegativeInt,
  /** Repos the App reaches that Avalon doesn't watch, such as the memory repo. */
  elsewhere: Schema.optional(NonNegativeInt),
  /** Watched repos without the App, where work goes out as the owner; at most 20. */
  without: Schema.Array(Schema.String),
  /** The latest commands agents ran as the owner, newest first; at most 5. */
  ownerUses: Schema.Array(AvalonGitHubOwnerUse),
  /** No App is named anywhere, so the owner may make one from Settings. */
  canCreate: Schema.optional(Schema.Boolean),
  /**
   * The App Settings holds: who made it there and when, both null for one adopted from the host's
   * environment. `host` comes only from servers older than that adoption.
   */
  setUp: Schema.optional(
    Schema.Struct({
      source: Schema.Literals(["avalon", "host"]),
      name: Schema.NullOr(Schema.String),
      at: Schema.NullOr(NonNegativeInt),
      by: Schema.NullOr(Schema.String),
      /** The App's own settings on GitHub, where it can be deleted. */
      settingsUrl: Schema.NullOr(Schema.String),
    }),
  ),
  /** One row per account with watched repos; absent when Avalon can't tell the accounts. */
  accounts: Schema.optional(Schema.Array(AvalonGitHubAppAccount)),
  /** The account that owns the App, and its settings page when the login can open it. */
  appOwner: Schema.optional(Schema.String),
  appSettingsUrl: Schema.optional(Schema.String),
  /** Whether GitHub tells Avalon at once; owner-level readers only, absent with no App. */
  instant: Schema.optional(AvalonGitHubInstant),
  /**
   * Owner-level readers only, without `instant`: Avalon didn't make the App, has a public address,
   * and sets the App's webhook once an owner allows it (`avalon.github.app.hook.allow`).
   */
  instantOffer: Schema.optional(Schema.Boolean),
});
export type AvalonGitHubAgents = typeof AvalonGitHubAgents.Type;

export const AvalonGitHubStatus = Schema.Struct({
  orgId: AvalonOrgId,
  account: Schema.NullOr(AvalonGitHubAccount),
  signIn: Schema.NullOr(AvalonGitHubSignIn),
  /** Why the last sign-in didn't finish, until the next one starts. */
  failed: Schema.NullOr(Schema.String),
  /** Present while connected; an older server sends none. */
  watch: Schema.optional(AvalonGitHubWatch),
  /** Present on a server with Avalon's GitHub App support; an older one sends none. */
  agents: Schema.optional(AvalonGitHubAgents),
});
export type AvalonGitHubStatus = typeof AvalonGitHubStatus.Type;

export const AvalonGitHubInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonGitHubInput = typeof AvalonGitHubInput.Type;

/** Where routine automated GitHub reviews and triage report in Avalon Flow. */
export const AvalonGitHubNotifyMode = Schema.Literals(["github_only", "check_in", "chat"]);
export type AvalonGitHubNotifyMode = typeof AvalonGitHubNotifyMode.Type;

/** A repo Avalon may watch: the owner's or his organisations', where his login can push. */
export const AvalonGitHubRepo = Schema.Struct({
  repo: TrimmedNonEmptyString,
  /** Off when the owner said to leave it alone; forks of other people's repos start off. */
  watched: Schema.Boolean,
  fork: Schema.Boolean,
  /** An @-mention of the owner's own login here calls an agent too. */
  mentions: Schema.Boolean,
  triage: Schema.optional(Schema.Boolean),
  /** Optional dedicated agent id handling automated GitHub triggers for this repo. */
  agentId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** Delivery mode for routine automated GitHub updates; defaults to github_only. */
  notifyMode: Schema.optional(AvalonGitHubNotifyMode),
  /** Target group/channel chat id when notifyMode is "chat". */
  notifyChatId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  /** Who agents work as here: Avalon's GitHub App where it reaches the repo, else the owner. */
  agentsAs: Schema.optional(Schema.Literals(["app", "owner"])),
  /** Watched repos once Avalon has read them; an older server sends none. */
  guard: Schema.optional(AvalonGitHubBranchGuard),
});
export type AvalonGitHubRepo = typeof AvalonGitHubRepo.Type;

export const AvalonGitHubRepos = Schema.Struct({
  repos: Schema.Array(AvalonGitHubRepo),
  /** For an agent's own look: where Avalon's GitHub App stands on each account, and its GitHub page. */
  appAccounts: Schema.optional(Schema.Array(AvalonGitHubAppAccount)),
});
export type AvalonGitHubRepos = typeof AvalonGitHubRepos.Type;

/** What a person can choose for a repo: who handles it, and the chats its news can go to. */
export const AvalonGitHubRepoChoices = Schema.Struct({
  /** Handles every repo that names no agent; null while the company has none. */
  defaultAgentId: Schema.NullOr(AvalonAgentId),
  agents: Schema.Array(Schema.Struct({ agentId: AvalonAgentId, name: Schema.String })),
  /** Chats this person is in that only owners read, with the agents in each. */
  chats: Schema.Array(
    Schema.Struct({
      chatId: AvalonChatId,
      title: Schema.String,
      agentIds: Schema.Array(AvalonAgentId),
    }),
  ),
});
export type AvalonGitHubRepoChoices = typeof AvalonGitHubRepoChoices.Type;

/** The repos as a person's screen reads them; `notifyMode` is where the news goes now. */
export const AvalonGitHubReposView = Schema.Struct({
  ...AvalonGitHubRepos.fields,
  /** Absent from an older server, which can't say who handles a repo. */
  choices: Schema.optional(AvalonGitHubRepoChoices),
});
export type AvalonGitHubReposView = typeof AvalonGitHubReposView.Type;

/** Puts Avalon's GitHub App on these repos of one account, or takes it off, with the owner's login. */
export const AvalonGitHubAppReposSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  account: TrimmedNonEmptyString,
  repos: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(100)),
  on: Schema.Boolean,
});
export type AvalonGitHubAppReposSetInput = typeof AvalonGitHubAppReposSetInput.Type;

export const AvalonGitHubAppReposResult = Schema.Struct({
  changed: NonNegativeInt,
  /** Why GitHub refused the rest, in plain words; null when every repo changed. */
  problem: Schema.NullOr(Schema.String),
});
export type AvalonGitHubAppReposResult = typeof AvalonGitHubAppReposResult.Type;

export const AvalonGitHubAppCreateStart = Schema.Struct({
  /** The page on Avalon's server that posts the manifest to GitHub, with its one-hour state. */
  path: Schema.String,
  /** The name it suggests; GitHub App names are global, so the owner may change it. */
  name: Schema.String,
});
export type AvalonGitHubAppCreateStart = typeof AvalonGitHubAppCreateStart.Type;

export const AvalonGitHubAppDisconnected = Schema.Struct({
  /** Where the App can still be deleted on GitHub. */
  settingsUrl: Schema.NullOr(Schema.String),
});
export type AvalonGitHubAppDisconnected = typeof AvalonGitHubAppDisconnected.Type;

/**
 * Whether Avalon asked GitHub about its App again, nothing more: false within two minutes of the last
 * ask, or with no App or key to ask with.
 */
export const AvalonGitHubAppLooked = Schema.Struct({ looked: Schema.Boolean });
export type AvalonGitHubAppLooked = typeof AvalonGitHubAppLooked.Type;

/** What setting the App's webhook did once an owner allowed it; `elsewhere` left another's address. */
export const AvalonGitHubHookAllowed = Schema.Struct({
  outcome: Schema.Literals(["set", "address", "none", "elsewhere", "error"]),
});
export type AvalonGitHubHookAllowed = typeof AvalonGitHubHookAllowed.Type;

/** Protects these repos' default branch from Avalon's App with a ruleset, or removes Avalon's own. */
export const AvalonGitHubGuardSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  repos: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(100)),
  on: Schema.Boolean,
});
export type AvalonGitHubGuardSetInput = typeof AvalonGitHubGuardSetInput.Type;

export const AvalonGitHubGuardSetResult = Schema.Struct({
  changed: NonNegativeInt,
  /** Each repo GitHub or Avalon refused, why, and GitHub's own words when it gave some. */
  failed: Schema.Array(
    Schema.Struct({
      repo: Schema.String,
      problem: AvalonGitHubGuardProblem,
      said: Schema.NullOr(Schema.String),
    }),
  ),
});
export type AvalonGitHubGuardSetResult = typeof AvalonGitHubGuardSetResult.Type;

/** One repo's switch; `repo` null sets every repo back to the default (watch everything). */
export const AvalonGitHubRepoSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  repo: Schema.NullOr(TrimmedNonEmptyString),
  watched: Schema.optional(Schema.Boolean),
  mentions: Schema.optional(Schema.Boolean),
  triage: Schema.optional(Schema.Boolean),
  agentId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  notifyMode: Schema.optional(AvalonGitHubNotifyMode),
  notifyChatId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type AvalonGitHubRepoSetInput = typeof AvalonGitHubRepoSetInput.Type;

/** Starts a sign-in with a code, or, given `token`, signs in with a token the owner made. */
export const AvalonGitHubConnectInput = Schema.Struct({
  orgId: AvalonOrgId,
  token: Schema.optional(AvalonConnectionKey),
});
export type AvalonGitHubConnectInput = typeof AvalonGitHubConnectInput.Type;

const AvalonError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonConnectionRpcs = [
  Rpc.make("avalon.connections.list", {
    payload: AvalonConnectionsInput,
    success: AvalonConnectionsView,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.get", {
    payload: AvalonConnectionRef,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.add", {
    payload: AvalonConnectionAddInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setKey", {
    payload: AvalonConnectionSetKeyInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.refreshTools", {
    payload: AvalonConnectionRef,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setToolModes", {
    payload: AvalonConnectionSetToolModesInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setToolAudience", {
    payload: AvalonConnectionSetToolAudienceInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setTeammatesAllowed", {
    payload: AvalonConnectionSetTeammatesAllowedInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.acceptToolChanges", {
    payload: AvalonConnectionAcceptInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.update", {
    payload: AvalonConnectionUpdateInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setReach", {
    payload: AvalonConnectionSetReachInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.remove", {
    payload: AvalonConnectionRef,
    success: AvalonConnectionsView,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.calls", {
    payload: AvalonConnectionCallsInput,
    success: AvalonConnectionCalls,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.signInStart", {
    payload: AvalonConnectionSignInStartInput,
    success: AvalonConnectionSignInStart,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.signInFinish", {
    payload: AvalonConnectionSignInFinishInput,
    success: AvalonConnectionDetail,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setSignInClient", {
    payload: AvalonConnectionSetSignInClientInput,
    success: AvalonConnectionsView,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.setSendFrom", {
    payload: AvalonConnectionSetSendFromInput,
    success: AvalonConnectionSetSendFrom,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.sendEdited", {
    payload: AvalonConnectionSendEditedInput,
    success: AvalonConnectionSendEdited,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.saveEdited", {
    payload: AvalonConnectionSaveEditedInput,
    success: AvalonConnectionSaveEdited,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.mine", {
    payload: AvalonConnectionsInput,
    success: AvalonMyMailbox,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.mineSignInStart", {
    payload: AvalonMyMailboxSignInStartInput,
    success: AvalonConnectionSignInStart,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.mineSignInFinish", {
    payload: AvalonConnectionSignInFinishInput,
    success: AvalonMyMailbox,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.mineRemove", {
    payload: AvalonMyMailboxRemoveInput,
    success: AvalonMyMailbox,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.mineAdd", {
    payload: AvalonConnectionAddInput,
    success: AvalonMyMailbox,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.mineSetKey", {
    payload: AvalonConnectionSetKeyInput,
    success: AvalonMyMailbox,
    error: AvalonError,
  }),
  Rpc.make("avalon.connections.moveMailbox", {
    payload: AvalonMailboxMoveInput,
    success: AvalonMyMailbox,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.connect.status", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubStatus,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.connect.start", {
    payload: AvalonGitHubConnectInput,
    success: AvalonGitHubStatus,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.connect.cancel", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubStatus,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.disconnect", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubStatus,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.repos", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubReposView,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.repos.set", {
    payload: AvalonGitHubRepoSetInput,
    success: AvalonGitHubRepos,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.app.create", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubAppCreateStart,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.app.disconnect", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubAppDisconnected,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.app.look", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubAppLooked,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.app.hook.allow", {
    payload: AvalonGitHubInput,
    success: AvalonGitHubHookAllowed,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.app.repos.set", {
    payload: AvalonGitHubAppReposSetInput,
    success: AvalonGitHubAppReposResult,
    error: AvalonError,
  }),
  Rpc.make("avalon.github.guard.set", {
    payload: AvalonGitHubGuardSetInput,
    success: AvalonGitHubGuardSetResult,
    error: AvalonError,
  }),
] as const;

// Owner-level settings (`AVALON_RPC_ACCESS`): what outside services agents reach, and with what key.
export const AVALON_CONNECTION_RPC_SCOPES = {
  "avalon.connections.list": AuthAvalonChatScope,
  "avalon.connections.get": AuthAvalonChatScope,
  "avalon.connections.add": AuthAvalonChatScope,
  "avalon.connections.setKey": AuthAvalonChatScope,
  "avalon.connections.refreshTools": AuthAvalonChatScope,
  "avalon.connections.setToolModes": AuthAvalonChatScope,
  "avalon.connections.setToolAudience": AuthAvalonChatScope,
  "avalon.connections.setTeammatesAllowed": AuthAvalonChatScope,
  "avalon.connections.acceptToolChanges": AuthAvalonChatScope,
  "avalon.connections.update": AuthAvalonChatScope,
  "avalon.connections.setReach": AuthAvalonChatScope,
  "avalon.connections.remove": AuthAvalonChatScope,
  "avalon.connections.calls": AuthAvalonChatScope,
  "avalon.connections.signInStart": AuthAvalonChatScope,
  "avalon.connections.signInFinish": AuthAvalonChatScope,
  "avalon.connections.setSignInClient": AuthAvalonChatScope,
  "avalon.connections.setSendFrom": AuthAvalonChatScope,
  "avalon.connections.sendEdited": AuthAvalonChatScope,
  "avalon.connections.saveEdited": AuthAvalonChatScope,
  "avalon.connections.mine": AuthAvalonChatScope,
  "avalon.connections.mineSignInStart": AuthAvalonChatScope,
  "avalon.connections.mineSignInFinish": AuthAvalonChatScope,
  "avalon.connections.mineRemove": AuthAvalonChatScope,
  "avalon.connections.mineAdd": AuthAvalonChatScope,
  "avalon.connections.mineSetKey": AuthAvalonChatScope,
  "avalon.connections.moveMailbox": AuthAvalonChatScope,
  "avalon.github.connect.status": AuthAvalonChatScope,
  "avalon.github.connect.start": AuthAvalonChatScope,
  "avalon.github.connect.cancel": AuthAvalonChatScope,
  "avalon.github.disconnect": AuthAvalonChatScope,
  "avalon.github.repos": AuthAvalonChatScope,
  "avalon.github.repos.set": AuthAvalonChatScope,
  "avalon.github.app.repos.set": AuthAvalonChatScope,
  "avalon.github.guard.set": AuthAvalonChatScope,
  "avalon.github.app.create": AuthAvalonChatScope,
  "avalon.github.app.disconnect": AuthAvalonChatScope,
  "avalon.github.app.hook.allow": AuthAvalonChatScope,
  "avalon.github.app.look": AuthAvalonChatScope,
} as const;
