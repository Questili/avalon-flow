import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonAccess,
  avalonOwnerLevel,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_SIGN_IN_CLIENTS,
  AVALON_SIGN_IN_RETURN_BY_SCHEME,
  AvalonConnectionKey,
  avalonIsOwnerClientService,
  type AvalonOwnerClientService,
  type AvalonConnection,
  type AvalonConnectionAcceptInput,
  type AvalonConnectionAddInput,
  type AvalonConnectionCall,
  type AvalonConnectionDetail,
  type AvalonConnectionId,
  type AvalonConnectionRef,
  type AvalonConnectionPreset,
  type AvalonConnectionService,
  type AvalonConnectionSetSignInClientInput,
  type AvalonConnectionSetToolModesInput,
  type AvalonConnectionSignInFinishInput,
  type AvalonConnectionSignInReturn,
  type AvalonConnectionSignInStart,
  type AvalonConnectionSignInStartInput,
  type AvalonConnectionsView,
  type AvalonConnectionTool,
  type AvalonConnectionToolDefinition,
  type AvalonConnectionToolMode,
  type AvalonMyMailbox,
} from "@t3tools/contracts/avalonConnections";
import type {
  AvalonConnectionToolAudience,
  AvalonConnectionToolHold,
} from "@t3tools/contracts/avalonDecisionModel";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";
import {
  AVALON_SERVICE_SLOW,
  AVALON_SERVICE_UNREACHED,
  avalonFailureText,
} from "./avalonAnswers.ts";
import {
  AVALON_KEY_CLEARED,
  type AvalonKeyAddress,
  avalonKeyAddress,
  avalonKeyAddressLeft,
} from "./avalonKeyAddress.ts";
import { avalonSettingSetAll, avalonSettingSpread } from "./avalonSettingsSpread.ts";
import { avalonSearchText } from "./avalonSearchText.ts";

/**
 * The owner's Connections screens: plain-word states for connections and their tools, the Add
 * form's check, and the add and remove flows. Web and mobile only draw what this returns.
 */
/** How a pasted key or secret is kept, said the same way under every key field. */
export const AVALON_KEY_KEPT = msg("Avalon Flow stores it and never shows it again.");

export const AVALON_CONNECTIONS_COPY = {
  describedChanged: msg("What the service says it does changed too."),
  inputsChanged: msg("What it takes changed too."),
  title: msg("Connections"),
  noAvalon: msg("Connect to your Avalon Flow to manage its connections."),
  github: "GitHub",
  rowDetail: msg("Outside services your agents can read from."),
  intro: msg(
    "Agents use these only in chats only you can see, and nothing is sent without your Confirm.",
  ),
  add: msg("Add connection"),
  emptyTitle: msg("Nothing connected yet"),
  emptyDetail: msg("Connect a service and your agents can look things up in it for you."),
  loadFailed: msg("Couldn't load your connections"),
  onlyOwner: msg("Only owners manage connections."),
  insideAsk: (host: string, resolve: M = mSource) =>
    resolve(msg`${{ host }} is inside your own network. Allow this connection to reach it?`),
  insideAllow: msg("Allow"),
  reachesInside: (host: string, resolve: M = mSource) =>
    resolve(msg`${{ host }}, an address inside your network`),
  addTitle: msg("Add a connection"),
  serviceLabel: msg("Service"),
  searchServices: msg("Search services"),
  nameLabel: msg("Name"),
  nameOptional: msg("Name (optional)"),
  namePlaceholder: msg("Shown to you and your agents"),
  urlLabel: msg("Server address"),
  urlPlaceholder: "https://mcp.example.com/mcp",
  keyLabel: msg("Key"),
  keyPlaceholder: msg("Paste the key"),
  keyHint: AVALON_KEY_KEPT,
  keyOptional: msg("Leave empty if the server needs no key."),
  headerLabel: msg("Header name (optional)"),
  headerPlaceholder: msg("For example, X-API-Key"),
  headerHint: msg("Only if the server wants the key in a header of its own."),
  connect: msg("Connect"),
  connecting: msg("Connecting…"),
  soon: msg("Can't be added yet"),
  signIn: msg("Sign in"),
  signInAgain: msg("Sign in again"),
  signInTo: (label: string, resolve: M = mSource) => resolve(msg`Sign in to ${{ label }}`),
  signInOpens: (host: string, resolve: M = mSource) =>
    resolve(msg`Opens ${{ host }} to sign in. Avalon Flow never sees your password.`),
  waiting: msg("Waiting for you to sign in…"),
  waitingDetail: (host: string, resolve: M = mSource) =>
    resolve(msg`Finish signing in at ${{ host }}. This page updates when you're back.`),
  pasteLabel: msg("Didn't come back?"),
  pasteHint: msg("After signing in, copy the address of the page you land on and paste it here."),
  pastePlaceholder: "https://…?code=…",
  finish: msg("Finish"),
  needsSetup: msg("Needs setup"),
  orgLabel: msg("Organization"),
  orgPlaceholder: msg("Optional, for example my-company"),
  secretUrlLabel: msg("Server address"),
  secretUrlPlaceholder: "https://…zohomcp.com/mcp/…",
  secretUrlHint: msg(
    "This address works like a password. Avalon Flow stores it and never shows it again.",
  ),
  redirectLabel: msg("Return address"),
  copy: msg("Copy"),
  copied: msg("Copied"),
  saveClient: msg("Save and continue"),
  ownClient: msg("This account signs in with its own client"),
  ownClientDetail: msg("For an account whose organization keeps its sign-in client to itself."),
  usualClient: msg("Use the usual client"),
  accountTitle: msg("Account"),
  noteLabel: msg("What it's for"),
  notePlaceholder: msg("For example: client work, or personal, never send from here"),
  noteHint: msg("Your agents read this when they choose which account to send from."),
  noteNone: msg("No note yet"),
  noteAdd: msg("Add a note"),
  noteEdit: msg("Edit note"),
  noteTitle: msg("What is this account for?"),
  sendsFrom: msg("Sends from"),
  defaultAddress: msg("default"),
  toolsTitle: msg("Tools"),
  modeOff: msg("Off"),
  modeAllowed: msg("Allowed"),
  modeAskFirst: msg("Ask me first"),
  modeWaitsForTap: msg("Waits for your tap"),
  modeLabel: msg("When asked"),
  audienceLabel: msg("Who can use it"),
  audienceTeammates: msg("Teammates can use this"),
  audienceOwnerOnly: msg("Owner level only"),
  audienceChangesAccess: msg("Owner level only by default: changes access."),
  audienceDeletes: msg("Owner level only by default: deletes permanently."),
  teammatesTitle: msg("Teammates can use this connection"),
  teammatesDetail: msg(
    "Teammates use shared tools through the company's agents. Any payment, outgoing mail, access change, permanent deletion or unclear action waits for an owner to confirm.",
  ),
  openWaits: msg("Waiting for an owner to say yes."),
  openAsked: (name: string) => msg`${{ name }} asked for everyone to use it.`,
  openNeedsOwner: msg("An owner approves before everyone can use it."),
  openToYou: msg("Only you and the owners can use it now."),
  openToOne: (name: string) => msg`Only ${{ name }} and the owners can use it now.`,
  openToOwners: msg("Only owners can use it now."),
  openTakeBack: msg({ context: "withdraw a request that waits for an owner" })`Take back`,
  toolsDetailHeld: msg("Waits for your tap shows you a card with exactly what it will do."),
  alwaysAsk: msg("Sends from your account: always asks you"),
  holdNotJudged: msg("Not looked at yet."),
  holdUnsure: msg("Could not tell what this does."),
  holdSendsMoney: msg("Sends money. Choosing Allowed runs it without your tap."),
  holdSendsMail: msg("Sends mail. Choosing Allowed runs it without your tap."),
  holdChangedAfterAllowed: msg("Changed since you allowed it."),
  holdChangedSendsMoney: msg(
    "Changed since you allowed it, and sends money. Choosing Allowed runs it without your tap.",
  ),
  holdChangedSendsMail: msg(
    "Changed since you allowed it, and sends mail. Choosing Allowed runs it without your tap.",
  ),
  sendSignInLabel: msg("Sign in to send"),
  sendSignInDetail: msg("Sign in again to allow sending. Reading keeps working."),
  noTools: msg("This service lists no tools."),
  suggested: msg("Turn on suggested"),
  suggestedDetail: msg("Tools the service says only read, and sending set to ask you first."),
  refresh: msg("Check for changes"),
  refreshing: msg("Checking…"),
  changedTitle: msg("Changed since you last looked"),
  changedShort: msg("Changed"),
  lookAt: msg("Look at the change"),
  changedDetail: msg("Agents can still use it. Look at what changed when you have a moment."),
  accept: msg("Allow the new version"),
  acceptAll: msg("Allow all changes"),
  instructionsChanged: msg("The service changed its notes to agents."),
  callsTitle: msg("Recent use"),
  noCalls: msg("No agent has used this yet."),
  earlierCalls: msg("Earlier"),
  openWeb: msg("Can reach the open web"),
  reachTitle: msg("Reaches only this service"),
  reachRow: msg("Only reads this service"),
  reachShort: msg("Turn off if it can also read other websites."),
  reachDetail: msg(
    "Turn this off if the service can fetch pages from elsewhere. Agents then stop using it in a chat once they have read anything from outside.",
  ),
  pause: msg("Pause"),
  resume: msg("Resume"),
  pausedDetail: msg("Paused. Agents can't use it until you resume it."),
  rename: msg("Rename"),
  renameTitle: (mail: boolean, resolve: M = mSource) =>
    resolve(mail ? msg("Name in Avalon Flow") : msg("Rename service")),
  renameHint: msg("Shown in Avalon Flow instead of the address. The address doesn't change."),
  replaceKey: msg("Replace key"),
  replaceKeyTitle: msg("Replace the key"),
  replaceKeyDetail: msg("Avalon Flow checks the new key right away. The old one is forgotten."),
  ownerReplacesKey: msg("Only an owner can replace it."),
  ownerAdds: msg("Needs a key, so an owner adds it"),
  ownerAddsServerKey: msg("If the server needs a key, an owner adds it."),
  serverNeedsKey: msg("This server needs a key. Ask an owner to add it."),
  ownerSetsUp: msg("An owner sets this up first"),
  save: msg("Save"),
  remove: msg("Remove connection"),
  removeTitle: (label: string, resolve: M = mSource) => resolve(msg`Remove ${{ label }}?`),
  removeDetail: msg("Agents stop using it at once and Avalon Flow deletes its key."),
  removeConfirm: msg("Remove"),
} as const;

const isChatError = Schema.is(AvalonChatError);
const KEY_REFUSED = /refused the key/i;

/**
 * A failure the host sent back, in the owner's words, with what to do about it. Only owners replace
 * a key, so anyone else (`replacesKey` false) is told who can.
 */
function avalonConnectionErrorText(
  message: string,
  resolve: M = mSource,
  replacesKey = true,
): string {
  if (KEY_REFUSED.test(message))
    return resolve(
      replacesKey
        ? msg("The service didn't accept the key. Make a new key there and use Replace key.")
        : msg("The service didn't accept the key. Ask an owner to replace it."),
    );
  if (/key is missing/i.test(message))
    return resolve(
      replacesKey
        ? msg("The key is missing. Use Replace key to add it.")
        : msg("The key is missing. Ask an owner to add it."),
    );
  if (/couldn't reach/i.test(message)) return `${message} ${resolve(AVALON_SERVICE_UNREACHED)}`;
  if (/didn't answer in time/i.test(message)) return `${message} ${resolve(AVALON_SERVICE_SLOW)}`;
  if (/public internet addresses|only over https|name or password/i.test(message))
    return resolve(msg`${{ message }} Use the service's public https address.`);
  if (/redirect/i.test(message))
    return resolve(msg`${{ message }} Use the address the redirect points to.`);
  if (/HTTP (404|405)/.test(message))
    return resolve(msg`${{ message }} Check the server address the service gave you.`);
  return message;
}

/** Why an owner action on a connection failed, from the command's result. */
function avalonConnectionProblem(error: unknown, doing: string, resolve: M = mSource): string {
  if (isChatError(error) && error.reason === "disabled")
    return resolve(msg("Avalon Flow is turned off on this server."));
  // The service's own failure, passed on by the host, says what to fix there.
  if (
    isChatError(error) &&
    error.message !== "" &&
    !["not_allowed", "not_found", "conflict"].includes(error.reason)
  )
    return avalonConnectionErrorText(error.message, resolve);
  return avalonFailureText(
    error,
    resolve(msg`Couldn't ${{ doing }}.`),
    {
      gone: resolve(msg("That connection is no longer here.")),
      device: resolve(msg`This device isn't allowed to ${{ doing }}.`),
      ...(isChatError(error) && error.message === ""
        ? { refused: resolve(AVALON_CONNECTIONS_COPY.onlyOwner) }
        : {}),
    },
    resolve,
  );
}

export type AvalonConnectionTone = "ok" | "attention" | "error" | "muted";

export interface AvalonConnectionStatus {
  readonly tone: AvalonConnectionTone;
  readonly label: string;
  readonly detail: string;
}

/** The outside websites visuals may load from: rarely needed, so folded under Advanced. */
export const AVALON_VISUAL_HOSTS = {
  allowFailed: msg("Couldn't allow it."),
  openLink: msg("Open this link?"),
  advanced: msg("Advanced"),
  section: msg("Charts"),
  title: msg("Websites charts can load from"),
  count: (count: number, resolve: M = mSource) =>
    count === 0 ? resolve(msg("None")) : String(count),
  summary: (hosts: ReadonlyArray<string>, resolve: M = mSource) =>
    hosts.length === 0
      ? resolve(msg("None. Charts stay offline."))
      : hosts.length === 1
        ? (hosts[0] ?? "")
        : resolve(msg`${{ host: hosts[0] ?? "" }} and ${{ count: hosts.length - 1 }} more`),
  detail: msg(
    "Charts and pictures your agents make can't reach the internet. Add a website only if one needs maps, images or data from it. That website can see what the chart shows.",
  ),
  none: msg("None added."),
  placeholder: "maps.example.com",
  inputLabel: msg("Website to add"),
  add: msg("Add"),
  remove: msg("Remove"),
  addFailed: msg("Couldn't add that website."),
  removeFailed: msg("Couldn't remove that website."),
} as const;

/** The owner's one switch: charts load from any website, or only from the ones on the list. */
export const AVALON_VISUAL_SEAL = {
  title: msg("Seal charts"),
  open: msg(
    "Off. Charts your agents make can load maps, pictures and data from any website, and that website can see what the chart shows.",
  ),
  sealed: msg("On. Charts load only from the websites you allow below."),
  failed: msg("Couldn't change that."),
  ownerOnly: msg("Only an owner can choose where charts load from."),
};

const PROVIDER_NAMES: Record<NonNullable<AvalonConnection["preset"]>, string> = {
  github: "GitHub",
  posthog: "PostHog",
  sentry: "Sentry",
  google: "Google",
  zoho_books: "Zoho Books",
  microsoft: "Microsoft",
};

/** Who a connection is with, said beside its address: "Google", or the server's own host. */
export const avalonConnectionProvider = (
  connection: Pick<AvalonConnection, "preset" | "urlHost">,
) => (connection.preset === null ? connection.urlHost : PROVIDER_NAMES[connection.preset]);

/** One line on how a connection stands: paused, broken, waiting on the owner, or working. */
export function avalonConnectionStatus(
  connection: AvalonConnection,
  resolve: M = mSource,
  /** False for someone who manages connections but isn't an owner. */
  replacesKey = true,
): AvalonConnectionStatus {
  if (connection.paused)
    return {
      tone: "muted",
      label: resolve(msg("Paused")),
      detail: resolve(AVALON_CONNECTIONS_COPY.pausedDetail),
    };
  // Ahead of errors: an expired sign-in also fails every listing until the owner signs in.
  if (connection.state === "needs_sign_in")
    return {
      tone: "error",
      label: resolve(msg("Needs sign-in")),
      detail: resolve(msg("Sign in again to keep using it.")),
    };
  if (connection.state === "error" || connection.lastError !== null)
    return {
      tone: "error",
      label: resolve(msg("Can't connect")),
      detail: avalonConnectionErrorText(
        connection.lastError ?? resolve(msg("Avalon Flow couldn't reach it.")),
        resolve,
        replacesKey,
      ),
    };
  const changed = connection.changedTools;
  const instructions =
    connection.instructionsDigest !== null &&
    connection.instructions !== connection.acceptedInstructions;
  if (
    connection.needsSignInToSend === true &&
    !(connection.state === "needs_review" || changed > 0 || instructions)
  )
    return {
      tone: "attention",
      label: resolve(AVALON_CONNECTIONS_COPY.sendSignInLabel),
      detail: resolve(AVALON_CONNECTIONS_COPY.sendSignInDetail),
    };
  if (connection.state === "needs_review" || changed > 0 || instructions)
    return {
      tone: "attention",
      label: resolve(msg("Needs a look")),
      detail:
        changed > 0
          ? resolve(
              msg`${plural(
                { count: changed },
                {
                  one: part`${{ count: changed }} tool changed since you last looked.`,
                  other: part`${{ count: changed }} tools changed since you last looked.`,
                },
              )}`,
            )
          : resolve(AVALON_CONNECTIONS_COPY.instructionsChanged),
    };
  return {
    tone: connection.readTools === 0 ? "muted" : "ok",
    label: connection.readTools === 0 ? resolve(msg("No tools on")) : resolve(msg("On")),
    detail:
      connection.readTools === 0
        ? resolve(msg("Turn on the tools agents may use."))
        : (connection.sendAs?.length ?? 0) > 0 && connection.needsSignInToSend !== true
          ? resolve(msg("Avalon Flow reads it, and sends only after you confirm."))
          : resolve(
              msg`${plural(
                { count: connection.readTools },
                {
                  one: part`Agents can use ${{ count: connection.readTools }} tool.`,
                  other: part`Agents can use ${{ count: connection.readTools }} tools.`,
                },
              )}`,
            ),
  };
}

/** How a tool stands for the owner: off, on, new since the list was first read, or changed. */
export type AvalonToolState = "off" | "on" | "changed";

export interface AvalonToolChange {
  readonly before: string | null;
  readonly after: string | null;
  /** What it takes, or the labels the service gives it, changed too. */
  readonly inputsChanged: boolean;
  readonly labelsChanged: boolean;
}

export interface AvalonToolRow {
  readonly name: string;
  /** The service's title for it, else its name. */
  readonly title: string;
  readonly description: string | null;
  readonly state: AvalonToolState;
  readonly on: boolean;
  readonly mode: AvalonConnectionToolMode;
  /** The marks this tool can take: a tool that sends is never Read. */
  readonly modes: ReadonlyArray<AvalonConnectionToolMode>;
  readonly alwaysAsk: boolean;
  /** What one tap on "suggested" sets: Read for a tool that only reads, Ask me for sending. */
  readonly suggested: AvalonConnectionToolMode | null;
  readonly openWeb: boolean;
  /** Why each call waits for a tap nobody owner-level chose, shown under the description. */
  readonly hold: AvalonConnectionToolHold | null;
  /** Who may ask an agent to run this tool on a company remote connection. */
  readonly audience: AvalonConnectionToolAudience | null;
  readonly audienceOwnerSet: boolean;
  readonly ownerOnlyReason: "changesAccess" | "irreversibleDelete" | null;
  readonly change: AvalonToolChange | null;
  readonly digest: string;
}

export const AVALON_TOOL_AUDIENCES = ["teammates", "owner_only"] as const;

export const avalonToolAudienceOptionLabel = (audience: AvalonConnectionToolAudience): string =>
  audience === "teammates"
    ? AVALON_CONNECTIONS_COPY.audienceTeammates
    : AVALON_CONNECTIONS_COPY.audienceOwnerOnly;

/** Why a tool is owner level only by default; nothing while teammates can't use it at all. */
export const avalonToolOwnerOnlyCopy = (
  row: Pick<AvalonToolRow, "ownerOnlyReason">,
  connection: Pick<AvalonConnection, "teammatesAllowed" | "openTo">,
) =>
  connection.teammatesAllowed === false && connection.openTo === undefined
    ? null
    : row.ownerOnlyReason === "changesAccess"
      ? AVALON_CONNECTIONS_COPY.audienceChangesAccess
      : row.ownerOnlyReason === "irreversibleDelete"
        ? AVALON_CONNECTIONS_COPY.audienceDeletes
        : null;

/**
 * What "Teammates can use this connection" says and offers: `takeBack` for the viewer's own ask,
 * `waits` for another teammate's, which only an owner answers.
 */
export function avalonTeammatesSwitch(
  connection: Pick<AvalonConnection, "teammatesAllowed" | "openTo" | "openAskedBy">,
  viewer: { readonly personId: string | undefined; readonly ownerLevel: boolean },
  resolve: M = mSource,
): { readonly detail: string; readonly control: "switch" | "takeBack" | "waits" } {
  const { openTo, openAskedBy } = connection;
  const general = resolve(AVALON_CONNECTIONS_COPY.teammatesDetail);
  if (connection.teammatesAllowed !== false) return { detail: general, control: "switch" };
  if (viewer.ownerLevel && openTo === undefined && openAskedBy === undefined)
    return { detail: general, control: "switch" };
  const mine = openAskedBy !== undefined && openAskedBy.personId === viewer.personId;
  const asked = mine
    ? resolve(AVALON_CONNECTIONS_COPY.openWaits)
    : openAskedBy !== undefined
      ? resolve(AVALON_CONNECTIONS_COPY.openAsked(openAskedBy.name))
      : viewer.ownerLevel
        ? null
        : resolve(AVALON_CONNECTIONS_COPY.openNeedsOwner);
  const now =
    openTo === undefined
      ? resolve(AVALON_CONNECTIONS_COPY.openToOwners)
      : openTo.personId === viewer.personId
        ? resolve(AVALON_CONNECTIONS_COPY.openToYou)
        : resolve(AVALON_CONNECTIONS_COPY.openToOne(openTo.name));
  return {
    detail: asked === null ? now : `${asked} ${now}`,
    control:
      viewer.ownerLevel || openAskedBy === undefined ? "switch" : mine ? "takeBack" : "waits",
  };
}

const HOLD_COPY = {
  not_judged: AVALON_CONNECTIONS_COPY.holdNotJudged,
  unsure: AVALON_CONNECTIONS_COPY.holdUnsure,
  sends_money: AVALON_CONNECTIONS_COPY.holdSendsMoney,
  sends_mail: AVALON_CONNECTIONS_COPY.holdSendsMail,
  changed: AVALON_CONNECTIONS_COPY.holdChangedAfterAllowed,
  changed_sends_money: AVALON_CONNECTIONS_COPY.holdChangedSendsMoney,
  changed_sends_mail: AVALON_CONNECTIONS_COPY.holdChangedSendsMail,
} as const satisfies Record<AvalonConnectionToolHold, unknown>;

/** The line under a held tool's description: why it waits, and what Allowed would do. */
export const avalonToolHoldCopy = (row: Pick<AvalonToolRow, "hold">) =>
  row.hold === null ? null : HOLD_COPY[row.hold];

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function toolChange(
  definition: AvalonConnectionToolDefinition,
  accepted: AvalonConnectionToolDefinition | null,
): AvalonToolChange {
  return {
    before: accepted?.description ?? null,
    after: definition.description,
    inputsChanged: !same(definition.inputSchema, accepted?.inputSchema),
    labelsChanged: !same(definition.annotations, accepted?.annotations),
  };
}

/** The tools still listed: changed ones first, then the ones on, each group by name. */
export function avalonToolRows(
  tools: ReadonlyArray<AvalonConnectionTool>,
): ReadonlyArray<AvalonToolRow> {
  const rank = (row: AvalonToolRow) => (row.state === "changed" ? 0 : row.on ? 1 : 2);
  return [...tools]
    .filter((tool) => tool.removedAt === null)
    .map((tool): AvalonToolRow => {
      const on = tool.mode !== "off";
      // The server's reason is the call path's own; while it holds, the row shows the wait.
      const hold = on && tool.alwaysAsk !== true ? (tool.hold ?? null) : null;
      const mode: AvalonConnectionToolMode = !on ? "off" : hold !== null ? "ask" : tool.mode;
      const audience = tool.audience ?? null;
      const audienceOwnerSet = tool.audienceOwnerSet === true;
      const ownerOnlyReason =
        audience === "owner_only" && !audienceOwnerSet && tool.marks !== undefined
          ? tool.marks.changesAccess === "yes"
            ? ("changesAccess" as const)
            : tool.marks.irreversibleDelete === "yes"
              ? ("irreversibleDelete" as const)
              : null
          : null;
      return {
        name: tool.name,
        title: tool.definition.title ?? tool.name,
        description: tool.definition.description,
        state: tool.changed ? "changed" : on ? "on" : "off",
        on,
        mode,
        modes: tool.alwaysAsk === true ? ["off", "ask"] : ["off", "read", "ask"],
        alwaysAsk: tool.alwaysAsk === true,
        // A held tool is opened one look at a time, never by the bulk suggestion.
        suggested:
          hold === null &&
          (tool.suggestedMode === "read" ||
            (tool.alwaysAsk === true && tool.suggestedMode === "ask"))
            ? tool.suggestedMode
            : null,
        openWeb: tool.openWorld,
        hold,
        audience,
        audienceOwnerSet,
        ownerOnlyReason,
        change: tool.changed ? toolChange(tool.definition, tool.accepted) : null,
        digest: tool.pinDigest,
      };
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

type Modes = AvalonConnectionSetToolModesInput["modes"];

/** Marking one tool: any mark but Off names the definition shown so the owner's choice sticks. */
export const avalonToolMark = (row: AvalonToolRow, mode: AvalonConnectionToolMode): Modes =>
  mode === "off" ? [{ tool: row.name, mode }] : [{ tool: row.name, mode, digest: row.digest }];

/** One shared mode label for web and phone tool rows. */
export const avalonToolModeOptionLabel = (
  mode: AvalonConnectionToolMode,
  mail: boolean,
  resolve: M = mSource,
): string =>
  resolve(
    mode === "off"
      ? AVALON_CONNECTIONS_COPY.modeOff
      : mode === "read"
        ? AVALON_CONNECTIONS_COPY.modeAllowed
        : mail
          ? AVALON_CONNECTIONS_COPY.modeAskFirst
          : AVALON_CONNECTIONS_COPY.modeWaitsForTap,
  );

/** The off tools with a suggested mark, unchanged since shown: one tap sets them. */
export const avalonSuggestedModes = (rows: ReadonlyArray<AvalonToolRow>): Modes =>
  rows.flatMap((row) =>
    !row.on && row.suggested !== null && row.state !== "changed"
      ? [{ tool: row.name, mode: row.suggested, digest: row.digest }]
      : [],
  );

/** Accepting every change on screen, the server's notes included when they changed. */
export function avalonAcceptAll(
  ref: AvalonConnectionRef,
  connection: AvalonConnection,
  rows: ReadonlyArray<AvalonToolRow>,
): AvalonConnectionAcceptInput {
  const instructions =
    connection.instructionsDigest !== null &&
    connection.instructions !== connection.acceptedInstructions;
  return {
    ...ref,
    tools: rows
      .filter((row) => row.state === "changed")
      .map((row) => ({ tool: row.name, digest: row.digest })),
    ...(instructions && connection.instructionsDigest !== null
      ? { instructionsDigest: connection.instructionsDigest }
      : {}),
  };
}

/** What the Add sheet holds while the owner types. The key never leaves this form but to the host. */
export interface AvalonConnectionDraft {
  readonly service: AvalonConnectionService["service"];
  readonly label: string;
  readonly url: string;
  readonly key: string;
  /** Your own server's: the header the key goes in, when it isn't the usual one. */
  readonly header: string;
  readonly org: string;
  readonly secretUrl: string;
  /** This account's own client, where its service allows one (`accountClient`). */
  readonly clientId: string;
  readonly clientSecret: string;
  /** The address the key goes with. */
  readonly keyAt: AvalonKeyAddress;
}

export const avalonConnectionDraft = (
  service: AvalonConnectionService["service"],
): AvalonConnectionDraft => ({
  service,
  label: "",
  url: "",
  key: "",
  header: "",
  org: "",
  secretUrl: "",
  clientId: "",
  clientSecret: "",
  keyAt: avalonKeyAddress(),
});

/** The form once its address is left: another server's address clears the key. */
export function avalonConnectionDraftLeft(draft: AvalonConnectionDraft): AvalonConnectionDraft {
  const keyAt = avalonKeyAddressLeft(draft.keyAt, draft.url, draft.key.trim() !== "");
  return keyAt === draft.keyAt ? draft : { ...draft, keyAt, key: keyAt.cleared ? "" : draft.key };
}

/**
 * The form as Connect takes it, or `stopped` once when its key was cleared: say so instead. Whoever
 * may not give a key adds without one.
 */
export function avalonConnectionDraftReady(
  draft: AvalonConnectionDraft,
  may: AvalonConnectionSecrets = AVALON_ALL_SECRETS,
): {
  readonly draft: AvalonConnectionDraft;
  readonly stopped: boolean;
} {
  if (!may.key) return { stopped: false, draft: { ...draft, key: "", header: "" } };
  const left = avalonConnectionDraftLeft(draft);
  return left.keyAt.cleared
    ? { stopped: true, draft: { ...left, keyAt: { ...left.keyAt, cleared: false } } }
    : { stopped: false, draft: left };
}

/** What to say while the key is gone and no other was typed. */
export const avalonConnectionKeyCleared = (
  draft: AvalonConnectionDraft,
  may: AvalonConnectionSecrets = AVALON_ALL_SECRETS,
) => (may.key && draft.keyAt.cleared && draft.key === "" ? AVALON_KEY_CLEARED : null);

/** Something was typed into the Add sheet, so closing it asks first. */
export const avalonConnectionDraftTyped = (draft: AvalonConnectionDraft): boolean =>
  [
    draft.label,
    draft.url,
    draft.key,
    draft.header,
    draft.org,
    draft.secretUrl,
    draft.clientId,
    draft.clientSecret,
  ].some((field) => field.trim() !== "");

/** The service's line in the Add sheet's list: Google waits for its one-time setup. */
const avalonServiceNote = (service: AvalonConnectionService) =>
  !service.available
    ? AVALON_CONNECTIONS_COPY.soon
    : service.needsSetup
      ? AVALON_CONNECTIONS_COPY.needsSetup
      : service.connect === "sign_in"
        ? AVALON_CONNECTIONS_COPY.signIn
        : undefined;

/** The secrets the host takes only from an owner: a service's key, and the company's sign-in app. */
export interface AvalonConnectionSecrets {
  readonly key: boolean;
  readonly signInApp: boolean;
}
export const AVALON_ALL_SECRETS: AvalonConnectionSecrets = { key: true, signInApp: true };

/** Who adds a service instead, when this person can't; null when they can. A custom server needs no key. */
export const avalonServiceOwnerLine = (
  service: AvalonConnectionService,
  may: AvalonConnectionSecrets,
) =>
  !service.available
    ? null
    : service.connect === "key" && service.service !== "custom" && !may.key
      ? AVALON_CONNECTIONS_COPY.ownerAdds
      : service.connect === "sign_in" && service.needsSetup && !may.signInApp
        ? AVALON_CONNECTIONS_COPY.ownerSetsUp
        : null;

/** The quiet line under a service in the Add list: what it is for, unless something comes first. */
export const avalonServiceLine = (
  service: AvalonConnectionService,
  may: AvalonConnectionSecrets = AVALON_ALL_SECRETS,
) =>
  avalonServiceOwnerLine(service, may) ??
  (service.available && !service.needsSetup && service.purpose !== undefined
    ? service.purpose
    : avalonServiceNote(service));

/** Every service one can add, by name, with the server you name yourself last. */
export const avalonServiceChoices = (
  services: ReadonlyArray<AvalonConnectionService>,
  more: ReadonlyArray<AvalonConnectionService> | undefined,
): ReadonlyArray<AvalonConnectionService> =>
  [...services, ...(more ?? [])].sort(
    (a, b) =>
      Number(a.service === "custom") - Number(b.service === "custom") ||
      Number(b.available) - Number(a.available) ||
      a.label.localeCompare(b.label),
  );

/** The choices a search finds by name or purpose. Another service stays: it is what's left. */
export const avalonServicesFound = (
  choices: ReadonlyArray<AvalonConnectionService>,
  query: string,
): ReadonlyArray<AvalonConnectionService> => {
  const words = avalonSearchText(query).split(" ");
  return choices.filter((one) => {
    if (one.service === "custom") return true;
    const text = avalonSearchText(`${one.label} ${one.purpose ?? ""}`);
    return words.every((word) => text.includes(word));
  });
};

export { avalonIsOwnerClientService, type AvalonOwnerClientService };

/** One account's own client is offered exactly where its service's rule allows one. */
function accountClient(
  service: AvalonOwnerClientService,
  label: string = AVALON_CONNECTIONS_COPY.ownClient,
) {
  return AVALON_SIGN_IN_CLIENTS[service].accountClient
    ? { label, detail: AVALON_CONNECTIONS_COPY.ownClientDetail }
    : null;
}

/** One step of a one-time setup; `address` steps end with the return address to paste. */
export type AvalonSetupStep = { readonly text: string; readonly address: boolean };

/**
 * The one-time setup at Google or Microsoft: the steps, the exact return address, and what to
 * paste back. A Microsoft app made as these steps say keeps no secret; one with a Web redirect does.
 */
export const AVALON_OWNER_CLIENT_SETUP: Readonly<
  Record<
    AvalonOwnerClientService,
    {
      readonly title: string;
      readonly detail: string;
      readonly steps: ReadonlyArray<AvalonSetupStep>;
      readonly clientIdLabel: string;
      readonly clientIdPlaceholder: string;
      readonly secretLabel: string;
      readonly host: string;
      readonly changeClient: string;
      /** What offers one account its own client, where the service allows one. */
      readonly accountClient: { readonly label: string; readonly detail: string } | null;
    }
  >
> = {
  google: {
    title: msg("Set up Google once"),
    detail: msg(
      "About ten minutes on a computer, once. If your company already has a Google sign-in client for a mail app, add the address below to its Authorized redirect URIs and paste its client ID and secret instead.",
    ),
    steps: [
      msg(
        "In Google Cloud console (console.cloud.google.com), signed in to the company account, create a project named Avalon Flow.",
      ),
      msg("In APIs & Services → Library, turn on the Gmail API and the Google Calendar API."),
      msg(
        "In Google Auth Platform → Branding, fill in the app name, and under Audience choose Internal.",
      ),
      msg(
        "In Clients → Create client, choose Web application, and under Authorized redirect URIs add exactly this address:",
      ),
      msg("Copy the client ID and client secret Google shows, and paste them below."),
    ].map((text, index) => ({ text, address: index === 3 })),
    clientIdLabel: msg("Client ID"),
    clientIdPlaceholder: msg("…apps.googleusercontent.com"),
    secretLabel: msg("Client secret"),
    host: "accounts.google.com",
    changeClient: msg("Use a different Google client"),
    accountClient: accountClient("google", msg("This account is in another Google Workspace")),
  },
  microsoft: {
    title: msg("Set up Microsoft once"),
    detail: msg(
      "About ten minutes on a computer, once; your organization's admin may have to approve it. If your company already has an app with a Web redirect and a client secret, add the address below to its Web redirect URIs and paste its application ID and secret instead.",
    ),
    steps: [
      msg(
        "On a computer, open entra.microsoft.com, sign in with your work account, and go to App registrations → New registration.",
      ),
      msg(
        "Name it Avalon Flow. Under Supported account types, choose Accounts in any organizational directory and personal Microsoft accounts.",
      ),
      msg(
        "Under Redirect URI, choose Public client/native (mobile & desktop) and paste exactly this address, then Register:",
      ),
      msg("Open Authentication, turn on Allow public client flows, and save."),
      msg("On Overview, copy the Application (client) ID and paste it below. No secret is needed."),
    ].map((text, index) => ({ text, address: index === 2 })),
    clientIdLabel: msg("Application (client) ID"),
    clientIdPlaceholder: "00000000-0000-0000-0000-000000000000",
    secretLabel: msg("Client secret, only if you made one"),
    host: "login.microsoftonline.com",
    changeClient: msg("Use a different Microsoft app"),
    accountClient: accountClient("microsoft"),
  },
};

const makeSecret = Schema.decodeSync(AvalonConnectionKey);

/** The client the owner pasted for a service, checked before it goes to the host. */
export function avalonSignInClientCheck(
  orgId: AvalonOrgId,
  service: AvalonOwnerClientService,
  clientId: string,
  clientSecret: string,
  resolve: M = mSource,
):
  | { readonly ok: true; readonly input: AvalonConnectionSetSignInClientInput }
  | { readonly ok: false; readonly problem: string } {
  const setup = AVALON_OWNER_CLIENT_SETUP[service];
  const rule = AVALON_SIGN_IN_CLIENTS[service];
  const id = clientId.trim();
  const secret = clientSecret.trim();
  if (id === "")
    return {
      ok: false,
      problem: resolve(msg`Paste the ${{ label: resolve(setup.clientIdLabel) }}.`),
    };
  if (secret === "" && rule.secret === "required")
    return { ok: false, problem: resolve(msg("Paste both the client ID and the client secret.")) };
  if (!rule.clientId.test(id)) return { ok: false, problem: rule.notClientId };
  if (id.length > 512 || secret.length > 4096)
    return { ok: false, problem: resolve(msg("That's too long to be a sign-in client.")) };
  return {
    ok: true,
    input: {
      orgId,
      service,
      client: { clientId: id, ...(secret === "" ? {} : { clientSecret: makeSecret(secret) }) },
    },
  };
}

/**
 * The scheme a phone build's sign-in returns by, when the return page can hand back to it. An iOS
 * Personal Team build keeps the store scheme but has no associated domains, so it can't claim the
 * store app's https return: like a build the page doesn't know, it gets the copy fallback.
 */
export function avalonSignInScheme(
  scheme: string | undefined,
  build: { readonly ios: boolean; readonly personalTeam: boolean },
): keyof typeof AVALON_SIGN_IN_RETURN_BY_SCHEME | undefined {
  if (scheme === undefined || !Object.hasOwn(AVALON_SIGN_IN_RETURN_BY_SCHEME, scheme))
    return undefined;
  if (scheme === "kin" && build.ios && build.personalTeam) return undefined;
  return scheme as keyof typeof AVALON_SIGN_IN_RETURN_BY_SCHEME;
}

/**
 * The address a phone's sign-in sheet came back with, only when it answers the sign-in this phone
 * started (its `state` is the sign-in id); anything else is dropped before the host sees it.
 */
export function avalonSignInAnswer(signInId: string, returned: string | null): string | null {
  if (returned === null || !URL.canParse(returned)) return null;
  const states = new URL(returned).searchParams.getAll("state");
  return states.length === 1 && states[0] === signInId ? returned : null;
}

/** The sign-in to start for a draft, or the one thing to fix first. */
export function avalonSignInCheck(
  orgId: AvalonOrgId,
  draft: AvalonConnectionDraft,
  services: ReadonlyArray<AvalonConnectionService>,
  returnTo: AvalonConnectionSignInReturn,
  resolve: M = mSource,
):
  | { readonly ok: true; readonly input: AvalonConnectionSignInStartInput }
  | { readonly ok: false; readonly problem: string } {
  const service = services.find((entry) => entry.service === draft.service);
  if (service === undefined || service.connect !== "sign_in" || draft.service === "custom")
    return { ok: false, problem: resolve(msg("That service connects with a key.")) };
  const clientId = draft.clientId.trim();
  const clientSecret = draft.clientSecret.trim();
  const rule = avalonIsOwnerClientService(draft.service)
    ? AVALON_SIGN_IN_CLIENTS[draft.service]
    : undefined;
  const ownClient = rule?.accountClient === true && (clientId !== "" || clientSecret !== "");
  if (ownClient) {
    if (!rule.clientId.test(clientId)) return { ok: false, problem: rule.notClientId };
    if (clientSecret === "" && rule.secret === "required")
      return { ok: false, problem: resolve(msg("Paste the client secret too.")) };
  } else if (service.needsSetup)
    return { ok: false, problem: resolve(msg`Set up ${{ label: service.label }} first.`) };
  const label = draft.label.trim();
  const org = draft.org.trim();
  const secretUrl = draft.secretUrl.trim();
  if (label.length > 80)
    return { ok: false, problem: resolve(msg("Keep the name under 80 characters.")) };
  if (org !== "" && !/^[\w.-]{1,100}(\/[\w.-]{1,100})?$/.test(org))
    return {
      ok: false,
      problem: resolve(msg("Use the organization's short name, as in its address.")),
    };
  if (service.fields.includes("secretUrl")) {
    if (secretUrl === "")
      return {
        ok: false,
        problem: resolve(msg`Paste the server address ${{ label: service.label }} gave you.`),
      };
    if (!URL.canParse(secretUrl) || new URL(secretUrl).protocol !== "https:")
      return { ok: false, problem: resolve(msg("The address should start with https://.")) };
  }
  return {
    ok: true,
    input: {
      orgId,
      service: draft.service,
      returnTo,
      ...(label === "" ? {} : { label }),
      ...(org === "" || !service.fields.includes("org") ? {} : { org }),
      ...(secretUrl === "" || !service.fields.includes("secretUrl")
        ? {}
        : { secretUrl: makeSecret(secretUrl) }),
      ...(ownClient
        ? {
            client: {
              clientId,
              ...(clientSecret === "" ? {} : { clientSecret: makeSecret(clientSecret) }),
            },
          }
        : {}),
    },
  };
}

/** The services the sheet offers: those Avalon can add now, then those whose sign-in comes later. */
export const avalonAddableServices = (services: ReadonlyArray<AvalonConnectionService>) =>
  [...services].sort((a, b) => Number(b.available) - Number(a.available));

const makeKey = makeSecret;
/** What `AvalonConnectionAddInput` takes as a header's name. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;

/** The Add input for a draft, or the one thing to fix first. */
export function avalonConnectionAddCheck(
  orgId: AvalonOrgId,
  draft: AvalonConnectionDraft,
  services: ReadonlyArray<AvalonConnectionService>,
  resolve: M = mSource,
):
  | { readonly ok: true; readonly input: AvalonConnectionAddInput }
  | { readonly ok: false; readonly problem: string } {
  const service = services.find((entry) => entry.service === draft.service);
  if (service === undefined || !service.available)
    return {
      ok: false,
      problem:
        service === undefined
          ? resolve(msg("That service can't be added yet."))
          : resolve(msg`${{ label: service.label }} can't be added yet.`),
    };
  if (service.connect === "sign_in")
    return {
      ok: false,
      problem: resolve(msg`${{ label: service.label }} connects by signing in.`),
    };
  const label = draft.label.trim();
  const key = draft.key.trim();
  const url = draft.url.trim();
  const header = draft.service === "custom" ? draft.header.trim() : "";
  if (label.length > 80)
    return { ok: false, problem: resolve(msg("Keep the name under 80 characters.")) };
  if (key.length > 4096)
    return { ok: false, problem: resolve(msg("That key is too long to be a key.")) };
  if (draft.service !== "custom" && key === "")
    return {
      ok: false,
      problem: resolve(msg`Paste your ${{ label: service.label }} key to connect.`),
    };
  if (draft.service === "custom") {
    if (url === "") return { ok: false, problem: resolve(msg("Enter the server's address.")) };
    if (!URL.canParse(url) || new URL(url).protocol !== "https:")
      return { ok: false, problem: resolve(msg("The address should start with https://.")) };
    if (header !== "" && key === "")
      return { ok: false, problem: resolve(msg("Paste the key that goes in that header.")) };
    if (header !== "" && !HEADER_NAME.test(header))
      return {
        ok: false,
        problem: resolve(msg("Enter only the header's name, such as X-API-Key.")),
      };
  }
  return {
    ok: true,
    input: {
      orgId,
      service: draft.service,
      ...(label === "" ? {} : { label }),
      ...(draft.service === "custom" ? { url, auth: key === "" ? "none" : "key" } : {}),
      ...(header === "" ? {} : { header }),
      ...(key === "" ? {} : { key: makeKey(key) }),
    },
  };
}

export interface AvalonCallRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly ok: boolean;
  readonly time: string;
}

/** One line of what an agent asked: who, which tool, how it went, when. */
export function avalonCallRow(
  call: AvalonConnectionCall,
  now: Date,
  tools: ReadonlyArray<Pick<AvalonToolRow, "name" | "title">> = [],
  resolve: M = mSource,
): AvalonCallRow {
  const who = call.agentName ?? resolve(msg("An agent"));
  const tool = tools.find((row) => row.name === call.toolName)?.title ?? call.toolName;
  const outcome =
    call.status === "ok"
      ? resolve(msg("Done"))
      : call.status === "offered"
        ? resolve(msg("Asked you to connect it"))
        : call.status === "awaiting_approval"
          ? resolve(msg("Waiting for your Confirm"))
          : call.status === "refused"
            ? call.refusedReason === null
              ? resolve(msg("Not allowed"))
              : resolve(msg`Not allowed: ${{ reason: call.refusedReason }}`)
            : call.refusedReason === null
              ? resolve(msg("Failed"))
              : resolve(
                  msg`Failed: ${{ reason: avalonConnectionErrorText(call.refusedReason, resolve) }}`,
                );
  return {
    key: call.callId,
    title:
      call.status === "offered" ? `${who} · ${tool}` : resolve(msg`${{ who }} used ${{ tool }}`),
    detail: outcome,
    ok: call.status === "ok" || call.status === "offered",
    // oxlint-disable-next-line effecttsgo/global-date -- the shared clock-and-day label takes a Date.
    time: formatAvalonTime(new Date(call.createdAt), now),
  };
}

type Sent<A> = Promise<AtomCommandResult<A, unknown>>;
type Outcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly problem: string };

const settle = async <A>(
  sent: Sent<A>,
  doing: string,
  resolve: M = mSource,
): Promise<Outcome<A>> => {
  const result = await sent;
  return AsyncResult.isSuccess(result)
    ? { ok: true, value: result.value }
    : {
        ok: false,
        problem: avalonConnectionProblem(squashAtomCommandFailure(result), doing, resolve),
      };
};

/**
 * The owner's changes to connections, each answered in plain words. The host's live refresh
 * redraws the screens; `refresh` reads again at once for the screen that made the change.
 */
export function createAvalonConnectionActions(options: {
  readonly orgId: AvalonOrgId;
  readonly add: (input: AvalonConnectionAddInput) => Sent<AvalonConnectionDetail>;
  readonly remove: (input: AvalonConnectionRef) => Sent<AvalonConnectionsView>;
  readonly signInStart: (
    input: AvalonConnectionSignInStartInput,
  ) => Sent<AvalonConnectionSignInStart>;
  readonly signInFinish: (input: AvalonConnectionSignInFinishInput) => Sent<AvalonConnectionDetail>;
  readonly setSignInClient: (
    input: AvalonConnectionSetSignInClientInput,
  ) => Sent<AvalonConnectionsView>;
  readonly refresh: () => void;
  readonly resolve?: M;
}) {
  const { orgId } = options;
  const resolve = options.resolve ?? mSource;
  return {
    /** Starts signing in to a new service from the draft: the host answers with the page to open. */
    signInNew: async (
      draft: AvalonConnectionDraft,
      services: ReadonlyArray<AvalonConnectionService>,
      returnTo: AvalonConnectionSignInReturn,
    ): Promise<Outcome<AvalonConnectionSignInStart>> => {
      const checked = avalonSignInCheck(orgId, draft, services, returnTo, resolve);
      if (!checked.ok) return checked;
      return settle(options.signInStart(checked.input), "start the sign-in", resolve);
    },
    /** Starts signing in again to a connection whose sign-in expired. */
    signInAgain: (connectionId: AvalonConnectionId, returnTo: AvalonConnectionSignInReturn) =>
      settle(options.signInStart({ orgId, connectionId, returnTo }), "start the sign-in", resolve),
    /** Hands the address the service sent the browser back to to the host, which finishes. */
    signInFinish: async (response: string): Promise<Outcome<AvalonConnectionId>> => {
      const text = response.trim();
      if (text === "" || text.length > 16_384 || !/[?&]state=/.test(text))
        return {
          ok: false,
          problem: resolve(msg("Paste the whole address of the page you landed on.")),
        };
      const outcome = await settle(
        options.signInFinish({ orgId, response: text }),
        "finish the sign-in",
        resolve,
      );
      options.refresh();
      return outcome.ok ? { ok: true, value: outcome.value.connection.connectionId } : outcome;
    },
    setOwnerClient: async (
      service: AvalonOwnerClientService,
      clientId: string,
      clientSecret: string,
    ): Promise<Outcome<null>> => {
      const checked = avalonSignInClientCheck(orgId, service, clientId, clientSecret, resolve);
      if (!checked.ok) return checked;
      const outcome = await settle(
        options.setSignInClient(checked.input),
        "save the client",
        resolve,
      );
      options.refresh();
      return outcome.ok ? { ok: true, value: null } : outcome;
    },
    /**
     * Checks the draft, then connects: nothing is saved unless the service answered. An address
     * inside the owner's own network answers with `insideHost` to ask about; `allowInside` is the
     * owner's Allow for that host. Whoever may not give a key sent none, so a server that refuses
     * it wants one from an owner.
     */
    add: async (
      draft: AvalonConnectionDraft,
      services: ReadonlyArray<AvalonConnectionService>,
      allowInside?: string,
      may: AvalonConnectionSecrets = AVALON_ALL_SECRETS,
    ): Promise<
      Outcome<AvalonConnectionId> | { readonly ok: false; readonly insideHost: string }
    > => {
      const checked = avalonConnectionAddCheck(orgId, draft, services, resolve);
      if (!checked.ok) return checked;
      const sent = await options.add({
        ...checked.input,
        ...(allowInside === undefined ? {} : { allowInside }),
      });
      const failure = AsyncResult.isSuccess(sent) ? undefined : squashAtomCommandFailure(sent);
      if (isChatError(failure) && failure.insideHost !== undefined)
        return { ok: false, insideHost: failure.insideHost };
      const outcome = await settle(Promise.resolve(sent), "connect it", resolve);
      options.refresh();
      if (!may.key && isChatError(failure) && KEY_REFUSED.test(failure.message))
        return { ok: false, problem: resolve(AVALON_CONNECTIONS_COPY.serverNeedsKey) };
      return outcome.ok ? { ok: true, value: outcome.value.connection.connectionId } : outcome;
    },
    remove: async (connectionId: AvalonConnectionId): Promise<Outcome<null>> => {
      const outcome = await settle(options.remove({ orgId, connectionId }), "remove it", resolve);
      options.refresh();
      return outcome.ok ? { ok: true, value: null } : outcome;
    },
  };
}

export type AvalonConnectionActions = ReturnType<typeof createAvalonConnectionActions>;

/** Runs one owner change on a connection and answers with the problem, if any. */
export const avalonConnectionChange = async <A>(
  sent: Sent<A>,
  doing: string,
  resolve: M = mSource,
) => {
  const outcome = await settle(sent, doing, resolve);
  return outcome.ok ? null : outcome.problem;
};

/**
 * Mail and calendar on one account's page: three decisions over its tools. Each writes through
 * the same per-tool modes; sending is only ever Off or Ask me, while solo calendar events may be
 * Allowed (events with other invitees always ask).
 */
export type AvalonMailPermission = "read" | "send" | "calendar";

const MAIL_TOOL_GROUP: Readonly<Record<string, AvalonMailPermission>> = {
  mail_list_threads: "read",
  mail_search: "read",
  mail_read_thread: "read",
  calendar_list_events: "read",
  calendar_get_event: "read",
  mail_send: "send",
  mail_reply: "send",
  calendar_save_event: "calendar",
  calendar_delete_event: "calendar",
};

const MAIN_CALENDAR_RULE = msg(
  "An event with no other guest can run without a tap on your main calendar (without checking its sharing) and on another calendar you own when its sharing can be read and shows no one else. A repeating series may still ask; anything with another guest, on a shared calendar, or when sharing can't be read asks you first.",
);

/** Each mail and calendar tool in a person's words, keyed by its stable name. */
const AVALON_MAIL_TOOL_COPY: Readonly<
  Record<string, { readonly title: string; readonly line: string }>
> = {
  mail_list_threads: {
    title: msg("See recent mail"),
    line: msg("The latest conversations in this inbox."),
  },
  mail_search: {
    title: msg("Search mail"),
    line: msg("Find messages by who sent them, words or dates."),
  },
  mail_read_thread: {
    title: msg("Read a conversation"),
    line: msg("One conversation, start to finish."),
  },
  calendar_list_events: {
    title: msg("See the calendar"),
    line: msg("Events over the coming days."),
  },
  calendar_get_event: {
    title: msg("Read an event"),
    line: msg("One event, with who's invited."),
  },
  mail_send: {
    title: msg("Send an email"),
    line: msg("A new email from this account."),
  },
  mail_reply: {
    title: msg("Reply to a conversation"),
    line: msg("An answer in a conversation."),
  },
  calendar_save_event: {
    title: msg("Add or change an event"),
    line: MAIN_CALENDAR_RULE,
  },
  calendar_delete_event: {
    title: msg("Delete an event"),
    line: MAIN_CALENDAR_RULE,
  },
  calendar_decline_event: {
    title: msg("Decline an invitation"),
    line: msg("Decline an event someone else invited you to. Always asks you."),
  },
};

const avalonMailToolGroup = (toolName: string): AvalonMailPermission | null =>
  MAIL_TOOL_GROUP[toolName] ?? null;

/** A mail account: Google or Microsoft, signed in through Avalon. */
export const avalonIsMailConnection = (connection: Pick<AvalonConnection, "kind" | "preset">) =>
  connection.kind === "builtin" &&
  (connection.preset === "google" || connection.preset === "microsoft");

/** What no setting of company mail lets an agent do alone. */
const MAIL_WAITS = msg(
  "Every agent can use company mail and calendars. Sending, declining invitations, and events with another guest or on a shared calendar always wait for you.",
);

export const AVALON_MAIL_COPY = {
  section: msg("Company mail and calendar"),
  open: msg("Open"),
  /** Under a choice one account's tools don't share. */
  differsByTool: msg("Set differently for each tool below. Pick one to set them all."),
  accountDetail: MAIL_WAITS,
  add: msg("Add company account"),
  addTitle: (provider: string, resolve: M = mSource) => resolve(msg`Add a ${{ provider }} account`),
  empty: msg("Add a Google or Microsoft account and your agents can read mail and your calendar."),
  loadFailed: msg("Couldn't load your accounts."),
  changeFailed: msg("Couldn't change that. Nothing else was changed."),
  agentsMay: msg("What agents may do"),
  eachTool: msg("Each tool"),
  eachToolDetail: (on: number, all: number, resolve: M = mSource) =>
    resolve(msg`${{ on }} of ${{ all }} on. Set them one by one here.`),
  pausedDetail: msg("Agents can't use it until you resume."),
  noteTitle: msg("What it's for"),
  noteNone: msg("Not set"),
  nameTitle: msg("Name"),
  sendsFromTitle: msg("Sends from"),
  signInTitle: msg("Sign-in"),
  signInDetail: msg("Renew it if the service asks you to."),
  accountSection: (mail: boolean, resolve: M = mSource) =>
    resolve(mail ? msg("Account") : msg("Service")),
  keyDetail: msg("Kept out of sight. Replace it when the service gives you a new one."),
  keyHint: msg("Avalon Flow checks it right away. Avalon Flow stores it and never shows it again."),
  hide: msg("Hide"),
  show: msg("Show"),
  turnOn: (count: number, resolve: M = mSource) => resolve(msg`Turn on (${{ count }})`),
  refreshDetail: msg("Ask the service for its current list."),
  check: msg("Check"),
  callsFailed: msg("Couldn't load recent use."),
  signInLapsed: msg("This account's sign-in stopped working, so agents can't use it."),
  removeAccount: msg("Remove this account"),
  removeService: msg("Remove this service"),
  nameNeeded: msg("Give it a name."),
  keyNeeded: msg("Paste the new key."),
  tooLong: msg("That's too long."),
  before: msg("Before"),
  now: msg("Now"),
  noDescription: msg("No description."),
  pauseTitle: msg("Pause"),
  pauseDetail: msg("Agents stop using it until you resume. Nothing else changes."),
  resumeTitle: msg("Paused"),
  removeRowDetail: msg("Agents stop using it at once."),
  pauseOrRemove: msg("Pause or remove"),
  otherServices: msg("Other services"),
  otherServicesEmpty: msg("Connect another service and your agents can look things up in it."),
  addService: msg("Add service"),
  addServiceTitle: msg("Add a service"),
  removeAccountDetail: msg("Agents stop using it at once and Avalon Flow forgets its sign-in."),
} as const;

export const AVALON_MAIL_PERMISSIONS: ReadonlyArray<{
  readonly permission: AvalonMailPermission;
  readonly title: string;
  readonly options: ReadonlyArray<{
    readonly value: AvalonConnectionToolMode;
    readonly label: string;
  }>;
}> = [
  {
    permission: "read",
    title: msg("Read mail and calendar"),
    options: [
      { value: "read", label: AVALON_CONNECTIONS_COPY.modeAllowed },
      { value: "ask", label: AVALON_CONNECTIONS_COPY.modeAskFirst },
      { value: "off", label: AVALON_CONNECTIONS_COPY.modeOff },
    ],
  },
  {
    permission: "send",
    title: msg("Send mail and replies"),
    options: [
      { value: "ask", label: AVALON_CONNECTIONS_COPY.modeAskFirst },
      { value: "off", label: AVALON_CONNECTIONS_COPY.modeOff },
    ],
  },
  {
    permission: "calendar",
    title: msg("Add, change or delete calendar events"),
    options: [
      { value: "read", label: AVALON_CONNECTIONS_COPY.modeAllowed },
      { value: "ask", label: AVALON_CONNECTIONS_COPY.modeAskFirst },
      { value: "off", label: AVALON_CONNECTIONS_COPY.modeOff },
    ],
  },
];

/** One account's value for a permission: one mode, `mixed` across its tools, or null with none. */
export type AvalonMailAccountValue = AvalonConnectionToolMode | "mixed";

const groupTools = (tools: ReadonlyArray<AvalonConnectionTool>, permission: AvalonMailPermission) =>
  tools.filter((tool) => tool.removedAt === null && avalonMailToolGroup(tool.name) === permission);

export function avalonMailAccountValue(
  tools: ReadonlyArray<AvalonConnectionTool>,
  permission: AvalonMailPermission,
): AvalonMailAccountValue | null {
  const spread = avalonSettingSpread(groupTools(tools, permission).map((tool) => tool.mode));
  return spread.kind === "none" ? null : spread.kind === "same" ? spread.value : "mixed";
}

/**
 * What one account must be sent to have `mode` for a permission: only its tools that differ,
 * never one waiting for a look at a change, and never Read for a tool that always asks.
 */
export function avalonMailModes(
  tools: ReadonlyArray<AvalonConnectionTool>,
  permission: AvalonMailPermission,
  mode: AvalonConnectionToolMode,
): Modes {
  if (mode === "read" && permission === "send") return [];
  const rows = avalonToolRows(groupTools(tools, permission)).filter(
    (row) => row.state !== "changed" && row.modes.includes(mode),
  );
  return avalonSettingSetAll(rows, (row) => row.mode, mode).flatMap((row) =>
    avalonToolMark(row, mode),
  );
}

/** A tool's line on an account's page: a person's words for mail tools, nothing else's model text. */
export const avalonToolCopy = (row: Pick<AvalonToolRow, "name" | "title">) =>
  AVALON_MAIL_TOOL_COPY[row.name] ?? { title: row.title, line: null };

const MAIL_ORDER = Object.keys(AVALON_MAIL_TOOL_COPY);

/** A mail account's tools in the order of the three rows: reads, sending, then the calendar. */
export const avalonMailToolOrder = (
  rows: ReadonlyArray<AvalonToolRow>,
): ReadonlyArray<AvalonToolRow> =>
  [...rows].sort(
    (a, b) =>
      Number(b.state === "changed") - Number(a.state === "changed") ||
      (MAIL_ORDER.indexOf(a.name) + 1 || 99) - (MAIL_ORDER.indexOf(b.name) + 1 || 99),
  );

/**
 * One use on an account's page, in a person's words: what was done, who, how it went, when. The
 * reason the host gave the agent is never shown; only an expired sign-in is said, as it's yours to fix.
 */
export function avalonUseRow(
  call: AvalonConnectionCall,
  now: Date,
  tools: ReadonlyArray<Pick<AvalonToolRow, "name" | "title">>,
  resolve: M = mSource,
): AvalonCallRow {
  const tool = tools.find((row) => row.name === call.toolName);
  const what = tool === undefined ? call.toolName : resolve(avalonToolCopy(tool).title);
  const outcome =
    call.status === "ok"
      ? resolve(msg("Done"))
      : call.status === "offered"
        ? resolve(msg("Asked you to connect it"))
        : call.status === "awaiting_approval"
          ? resolve(msg("Waiting for you"))
          : call.status === "refused"
            ? resolve(msg("Not allowed by your settings"))
            : /sign-?in/i.test(call.refusedReason ?? "")
              ? resolve(msg("Didn't go through: the sign-in had expired"))
              : resolve(msg("Didn't go through"));
  return {
    key: call.callId,
    title: what,
    // oxlint-disable-next-line effecttsgo/global-date -- the shared clock-and-day label takes a Date.
    detail: `${call.agentName ?? resolve(msg("An agent"))} · ${outcome} · ${formatAvalonTime(new Date(call.createdAt), now)}`,
    ok: call.status === "ok" || call.status === "offered" || call.status === "awaiting_approval",
    // oxlint-disable-next-line effecttsgo/global-date -- the shared clock-and-day label takes a Date.
    time: formatAvalonTime(new Date(call.createdAt), now),
  };
}

/**
 * Settings › Your mailbox, on web and phone: a person's own Google or Microsoft mail, which Avalon
 * drafts their follow-ups from and only they confirm sends from. The owner level sees whose
 * mailbox is connected and which address, never what is in it.
 */
export const AVALON_MY_MAILBOX_COPY = {
  title: msg("Your connections"),
  none: msg(
    "Avalon Flow drafts your follow-ups from it. Only you can send, and owners see its address, never your mail.",
  ),
  connected: (address: string, resolve: M = mSource) =>
    resolve(
      msg`Connected as ${{ address }}. Avalon Flow drafts your follow-ups from it; only you confirm what goes.`,
    ),
  needsSignIn: (address: string, resolve: M = mSource) =>
    resolve(
      msg`${{ address }} needs signing in again before Avalon Flow can draft or send from it.`,
    ),
  several: msg(
    "Avalon Flow drafts your follow-ups from these; only you confirm what goes from each.",
  ),
  connect: (label: string, resolve: M = mSource) => resolve(msg`Connect ${{ label }}`),
  /** On the web the row already names the provider. */
  connectShort: msg("Connect"),
  connectAnother: msg("Connect another mailbox"),
  notReady: (
    label: string,
    options?: { readonly connectionsInSettings?: boolean },
    resolve: M = mSource,
  ) =>
    options?.connectionsInSettings === false
      ? resolve(
          msg`${{ label }} isn't set up for this company yet. The owner sets it up once in Avalon Flow on a computer, under Settings › Connections.`,
        )
      : resolve(
          msg`${{ label }} isn't set up for this company yet. The owner sets it up once in Connections.`,
        ),
  signInAgain: msg("Sign in again"),
  disconnect: msg("Disconnect"),
  loadFailed: msg("Couldn't load your mailbox"),
  teammatesTitle: msg("Teammates' mailboxes"),
  teammatesFooter: msg("You see each address, never the mail in it."),
  yours: msg("Yours"),
  makeMine: msg("Make this my own mailbox"),
  makeMineRow: msg("Avalon Flow stops watching it for the company. Your sign-in stays."),
  makeMineTitle: (address: string, resolve: M = mSource) =>
    resolve(msg`Make ${{ address }} your own mailbox?`),
  makeMineDetail: msg(
    "Avalon Flow stops watching it for the company, and no bank alert is read from it. Your agents read it only when working for you, and only you confirm what goes from it. Cards waiting to send from it close unsent. What Avalon Flow already made from its mail stays the company's.",
  ),
  makeMineAction: msg("Make it mine"),
  makeCompanys: msg("Make this the company's mailbox"),
  makeCompanysTitle: (address: string, resolve: M = mSource) =>
    resolve(msg`Make ${{ address }} the company's mailbox?`),
  makeCompanysDetail: msg(
    "The company's agents can read everything in it when asked, older mail too, and what goes from it needs an owner's Confirm. Mail that came while it was yours won't be flagged. Cards waiting to send from it close unsent. What you sent from it stays yours.",
  ),
  makeCompanysAction: msg("Make it the company's"),
  signInStartFailed: msg("Couldn't start the sign-in."),
  signInFinishFailed: msg("Couldn't finish the sign-in."),
  disconnectFailed: msg("Couldn't disconnect this mailbox."),
  moveFailed: msg("Couldn't move this mailbox."),
  /** Whose and which, as far as either is known. */
  disconnectTheirsTitle: (address: string | null, name: string | null, resolve: M = mSource) =>
    resolve(
      name === null
        ? address === null
          ? msg("Disconnect this mailbox?")
          : msg`Disconnect ${{ address }}?`
        : address === null
          ? msg`Disconnect ${{ name }}'s mailbox?`
          : msg`Disconnect ${{ name }}'s mailbox, ${{ address }}?`,
    ),
  disconnectTheirsDetail: msg(
    "Avalon Flow will stop reading and sending mail with this mailbox. Only they can connect it again.",
  ),
} as const;

/** Who reads a person's own mailboxes, said under them: the owner's agents also prepare for him. */
export const avalonOwnMailboxReads = (
  kind: AvalonPersonAccess | null | undefined,
  count: number,
  resolve: M = mSource,
) =>
  kind === "owner"
    ? resolve(
        msg`${plural(
          { count },
          {
            "=1": "Your agents read it only when working for you, and only you can send from it.",
            other:
              "Your agents read these only when working for you, and only you can send from them.",
          },
        )}`,
      )
    : resolve(
        msg`${plural(
          { count },
          {
            "=1": "Agents read it only in your direct chats with them. Only you can send, and owners see its address, never your mail.",
            other:
              "Agents read these only in your direct chats with them. Only you can send, and owners see their addresses, never your mail.",
          },
        )}`,
      );

/** Under the mailboxes themselves: who reads them, after the sign-in one needs. */
export const avalonMyMailboxNote = (
  view: AvalonMyMailbox,
  kind: AvalonPersonAccess | null | undefined,
  resolve: M = mSource,
) => {
  const line = avalonMyMailboxLine(view, resolve);
  const reads = avalonOwnMailboxReads(kind, avalonMyMailboxes(view).length, resolve);
  return line._tag === "signIn" ? `${line.text} ${reads}` : reads;
};

export const avalonTakesMailbox = (kind: AvalonPersonAccess | null | undefined) =>
  avalonOwnerLevel(kind ?? undefined);

/** Every own mailbox, oldest first, from a host before several too. */
export const avalonMyMailboxes = (view: AvalonMyMailbox) =>
  view.mailboxes ?? (view.mailbox === null ? [] : [view.mailbox]);

/** What Your own mail says: none yet, several, or the one, connected or needing a sign-in. */
export const avalonMyMailboxLine = (view: AvalonMyMailbox, resolve: M = mSource) => {
  const all = avalonMyMailboxes(view);
  const mailbox = all[0];
  if (mailbox === undefined)
    return { _tag: "none" as const, text: resolve(AVALON_MY_MAILBOX_COPY.none) };
  if (all.length > 1)
    return { _tag: "several" as const, text: resolve(AVALON_MY_MAILBOX_COPY.several) };
  const address = mailbox.account ?? mailbox.preset ?? resolve(AVALON_MY_MAILBOX_COPY.title);
  return mailbox.state === "needs_sign_in" || mailbox.needsSignInToSend === true
    ? { _tag: "signIn" as const, text: AVALON_MY_MAILBOX_COPY.needsSignIn(address, resolve) }
    : { _tag: "connected" as const, text: AVALON_MY_MAILBOX_COPY.connected(address, resolve) };
};

/** Settings → Connections, top to bottom: what needs a sign-in, whose mail, what agents do with it. */
export const AVALON_CONNECTIONS_LIST = {
  attention: msg("Needs attention"),
  stopped: (address: string, resolve: M = mSource) =>
    resolve(msg`${{ address }} needs signing in again`),
  stoppedDetail: msg("Agents can't use this company mail until you sign in again."),
  stoppedSeveral: (count: number, resolve: M = mSource) =>
    resolve(msg`${{ count }} company mail accounts need signing in again`),
  stoppedSeveralDetail: msg("Agents can't use them until you sign in again. Open each one below."),
  ownMail: msg("Your own mail"),
  companyMail: msg("Company mail"),
  companyMailDetail: MAIL_WAITS,
  addCompanyMail: msg("Add company mail"),
  /** Company mailboxes shown before "Show N more": about a screen's worth. */
  companyMailShown: 8,
  moreMail: (count: number, resolve: M = mSource) =>
    resolve(
      msg`${plural(
        { count },
        {
          one: part`Show ${{ count }} more mailbox`,
          other: part`Show ${{ count }} more mailboxes`,
        },
      )}`,
    ),
  fewerMail: msg("Show fewer"),
  mailWork: msg("What agents do with company mail"),
  mailRulesDetail: msg("What agents do when certain mail arrives"),
  billsDetail: msg("Bills become suggested expenses"),
  waiting: (count: number, resolve: M = mSource) => resolve(msg`${{ count }} waiting`),
  otherConnections: msg("Other connections"),
  notConnected: msg("Not connected"),
  connected: msg("Connected"),
  stale: (time: string, resolve: M = mSource) =>
    resolve(msg`Avalon Flow's computer hasn't answered since ${{ time }}`),
  staleDetail: msg(
    "This is the last list it sent. Nothing here is lost; changes wait until it answers.",
  ),
} as const;

/** Company mail accounts whose sign-in stopped: said first on Connections, and kept in their group. */
export const avalonMailNeedingSignIn = (connections: ReadonlyArray<AvalonConnection>) =>
  connections.filter(
    (connection) =>
      avalonIsMailConnection(connection) &&
      !connection.paused &&
      connection.state === "needs_sign_in",
  );

export const avalonConnectionAttentionRank = (connection: AvalonConnection) => {
  const tone = avalonConnectionStatus(connection).tone;
  return tone === "error" || tone === "attention" ? 0 : 1;
};

/** Every company mail account in one group: what needs you first, then by address. */
export function avalonCompanyMail(connections: ReadonlyArray<AvalonConnection>) {
  const address = (connection: AvalonConnection) => connection.accountLabel ?? connection.label;
  return connections
    .filter(avalonIsMailConnection)
    .sort(
      (a, b) =>
        avalonConnectionAttentionRank(a) - avalonConnectionAttentionRank(b) ||
        address(a).localeCompare(address(b)),
    );
}

/** Only active company mailboxes can receive a mail rule. Personal mailboxes have their own read. */
export const avalonRuleMailboxes = (connections: ReadonlyArray<AvalonConnection>) =>
  connections.flatMap((one) =>
    avalonIsMailConnection(one) && one.state === "active" && !one.paused
      ? [{ connectionId: one.connectionId, name: one.accountLabel ?? one.label }]
      : [],
  );

/**
 * Services the Add a service list offers: those not connected yet by name, and the custom
 * server last, which can be added any number of times. Mail has its own add, so it isn't here.
 */
export function avalonServicesToAdd(
  services: ReadonlyArray<AvalonConnectionService>,
  connections: ReadonlyArray<Pick<AvalonConnection, "preset">>,
  more?: ReadonlyArray<AvalonConnectionService>,
): ReadonlyArray<AvalonConnectionService> {
  const held = new Set(connections.flatMap((one) => (one.preset === null ? [] : [one.preset])));
  return avalonServiceChoices(
    services.filter(
      (service) =>
        service.service !== "google" &&
        service.service !== "microsoft" &&
        !held.has(service.service as AvalonConnectionPreset),
    ),
    more,
  );
}

/** How many entries in a loaded list wait for someone's answer; null while it isn't loaded. */
export const avalonWaitingCount = <A>(
  rows: ReadonlyArray<A> | null,
  waiting: (row: A) => boolean,
): number | null => (rows === null ? null : rows.filter(waiting).length);

/** When a read last answered: now for a fresh one, the kept answer's time after a failed re-read. */
export const avalonHeldSince = (result: AsyncResult.AsyncResult<unknown, unknown>): number | null =>
  AsyncResult.isSuccess(result)
    ? result.timestamp
    : AsyncResult.isFailure(result)
      ? (Option.getOrNull(result.previousSuccess)?.timestamp ?? null)
      : null;

/** A mail account's own page: its name in Avalon, a stopped sign-in, and signing in again. */
export const AVALON_ACCOUNT_PAGE = {
  nameTitle: msg("Name in Avalon Flow"),
  addName: msg("Add a name"),
  stoppedTitle: msg("Needs sign-in"),
  stoppedDetail: msg(
    "Agents can't read or send from this account until you sign in again. Its settings and rules stay as they are.",
  ),
  pausedUntil: msg("Paused until you sign in again."),
  againDetail: (rules: number | null, resolve: M = mSource) =>
    rules === null || rules === 0
      ? resolve(msg("Its settings stay as they are."))
      : resolve(
          msg`${plural(
            { count: rules },
            {
              one: "Its settings and 1 rule stay as they are.",
              other: part`Its settings and ${{ count: rules }} rules stay as they are.`,
            },
          )}`,
        ),
} as const;

/** The name a person gave an account, or null when it only repeats the address or provider. */
export const avalonAccountName = (
  connection: Pick<AvalonConnection, "label" | "accountLabel" | "preset" | "urlHost">,
): string | null => {
  const label = connection.label.trim();
  return label === "" ||
    label === (connection.accountLabel ?? "") ||
    label === avalonConnectionProvider(connection)
    ? null
    : label;
};
