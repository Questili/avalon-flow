// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { mSource, msg, type M } from "gt-i18n";
import { avalonNow } from "./avalonNow.ts";
import {
  AVALON_TASKS_KEY_PATH,
  avalonIsLocalOnlyHost,
  type AvalonTasksKey,
  type AvalonTasksKeyReach,
} from "@t3tools/contracts";

import { avalonCount } from "./avalonCount.ts";
import { AVALON_DAY_MS } from "./avalonDays.ts";
import type { AvalonDevice } from "./avalonDevice.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";

/** The longest label the host takes for a key. */
export const AVALON_TASKS_KEY_LABEL_MAX = 60;
// A free label in the coding agent's own config: set-ups made while it was "avalon" keep working.
const SERVER_NAME = "avalon-flow";
/** Where the key goes in the setup lines the section always shows. */
export const AVALON_TASKS_KEY_STAND_IN = "YOUR_KEY";
/** @public Reach labels for the profile's key picker and key rows. */
export const AVALON_TASKS_KEY_REACH_LABELS = {
  tasks: "Tasks only",
  everything: "Everything you can do",
} as const satisfies Record<AvalonTasksKeyReach, string>;
/** The picker's order and its one line under each choice. */
export const AVALON_TASKS_KEY_REACHES = [
  {
    reach: "tasks",
    label: AVALON_TASKS_KEY_REACH_LABELS.tasks,
    hint: "Read and change your tasks. Nothing else.",
  },
  {
    reach: "everything",
    label: AVALON_TASKS_KEY_REACH_LABELS.everything,
    hint: "Clients, money, documents, memory and messages to your agents, as you.",
  },
] as const satisfies ReadonlyArray<{
  readonly reach: AvalonTasksKeyReach;
  readonly label: string;
  readonly hint: string;
}>;

/** A key from an older host carries no reach; those keys could always do everything. */
function avalonTasksKeyReachOf(key: Pick<AvalonTasksKey, "reach">): AvalonTasksKeyReach {
  return key.reach ?? "everything";
}

const ADDRESS_UNKNOWN = "The connection dropped before the address could be shown.";

/** Every sentence both clients say about a person's coding agent keys. */
export const AVALON_TASKS_KEYS_COPY = {
  title: "Coding agent keys",
  intro:
    "Connect Avalon Flow to any AI chat app or coding agent that supports MCP, like Claude, ChatGPT, Cursor, Codex, or Antigravity.",
  theirsIntro: (name: string) =>
    `Coding agent keys ${name} made for connected AI apps. Only ${name} can make one; you can remove them.`,
  none: "No keys yet.",
  noneTheirs: (name: string) => `${name} has no coding agent keys.`,
  loadFailed: "Couldn't load coding agent keys.",
  make: "Make a key",
  makeTitle: "Make a coding agent key",
  labelLabel: "What is it for?",
  labelHint: "A short name, such as the computer or tool, so you know which key is which.",
  labelMissing: "Give the key a short name.",
  reachTitle: "What can it do?",
  answerCards: msg("Let this agent confirm or dismiss cards for me"),
  reachFixed: "You can't change this later. To change it, make a new key.",
  create: "Make key",
  makeFailed: "Couldn't make the key.",
  remove: "Remove",
  removeFailed: "Couldn't remove the key.",
  removeGone: "That key is already gone, or isn't yours to remove.",
  copy: "Copy",
  copied: "Copied",
  done: "Done",
  madeTitle: (label: string) => `Key made: ${label}`,
  once: "Copy it now. Avalon Flow won't show this key again. If you lose it, remove it and make another.",
  can: "Your connected AI app can work on tasks as you do in Work, including your tasks on private projects. It can also read the projects, clients and docs you can see in Avalon Flow, money if you have Money, and, for owners, team memory.",
  tasksCan:
    "Your connected AI app can work on tasks as you do in Work, including your tasks on private projects. A task shows its project's key even if you can't open that project. This key can't open projects or reach your clients, money, docs, memory, people's details or agents.",
  cannot:
    "A task shows its project's key even if you can't open that project. Other entries marked private, or under a private client or project, stay out of every key.",
  keyLabel: "Key",
  addressLabel: "Address",
  setupTitle: "Connect your coding agent",
  /** The phone knows only the address it reaches Avalon by, which a computer may not share. */
  phoneAddress:
    "This is the address this phone reaches Avalon Flow by. If the computer running your AI app reaches Avalon Flow another way, use that address with the same ending.",
  localOnly:
    "This address only works on this computer. An AI app anywhere else needs the address your team reaches Avalon Flow by.",
  dropped: `${ADDRESS_UNKNOWN} Remove this key and make another.`,
  addressUnknown: ADDRESS_UNKNOWN,
  setupHow: "How to set it up",
  setupDetail: "The MCP server address and setup steps for your AI app",
  addressMissing: "Address unknown",
  foldedTitle: "Coding agent keys",
  foldedDetail:
    "Connect Avalon Flow to Claude, ChatGPT, Cursor, Codex, or any AI app that supports MCP.",
  show: "Show",
  standIn: `Each line has ${AVALON_TASKS_KEY_STAND_IN} where your key goes. Avalon Flow shows a key only once, when it is made.`,
  check:
    "To check it worked, ask your connected AI app to list your Avalon Flow tasks. This key's row then says when it was last used.",
} as const;

/** One key as a row: its label and one line of when it was made, when it ends and when last used. */
export interface AvalonTasksKeyRow {
  readonly sessionId: AvalonTasksKey["sessionId"];
  readonly label: string;
  readonly line: string;
  readonly reach: string;
  /** Offer Remove: false only when the host says this reader may not; an older host doesn't say. */
  readonly canRemove: boolean;
}

function expiresText(expiresAt: Date, now: Date): string {
  const when = formatAvalonTime(expiresAt, now);
  if (expiresAt.toDateString() === now.toDateString()) return `Expires today at ${when}`;
  // Nearest day: the key's expiry is stamped a moment after its creation, and ceil read that as 31 days.
  const left = Math.max(1, Math.round((expiresAt.getTime() - now.getTime()) / AVALON_DAY_MS));
  return `Expires ${when}, in ${avalonCount(left, "day")}`;
}

/** "Made 11 Nov · Expires 11 Dec, in 30 days · Never used". */
export function avalonTasksKeyRows(
  keys: readonly AvalonTasksKey[],
  now: Date = avalonNow(),
  resolve: M = mSource,
): readonly AvalonTasksKeyRow[] {
  return keys.map((key) => ({
    sessionId: key.sessionId,
    label: key.label,
    line: [
      ...(key.answerCards ? [resolve(msg("can answer cards"))] : []),
      `Made ${formatAvalonTime(new Date(key.createdAt), now)}`,
      expiresText(new Date(key.expiresAt), now),
      key.lastUsedAt === null
        ? "Never used"
        : `Last used ${formatAvalonTime(new Date(key.lastUsedAt), now)}`,
    ].join(" · "),
    reach: AVALON_TASKS_KEY_REACH_LABELS[avalonTasksKeyReachOf(key)],
    canRemove: key.canRevoke !== false,
  }));
}

/** The label as the host takes it, or why it can't be sent yet. */
export function avalonTasksKeyLabelCheck(
  typed: string,
):
  | { readonly ok: true; readonly label: string }
  | { readonly ok: false; readonly problem: string } {
  const label = typed.trim();
  return label === "" || label.length > AVALON_TASKS_KEY_LABEL_MAX
    ? { ok: false, problem: AVALON_TASKS_KEYS_COPY.labelMissing }
    : { ok: true, label };
}

/** The confirm before a key is removed; `holder` is null on your own keys. */
export function avalonTasksKeyRemoveCopy(label: string, holder: string | null) {
  const whose = holder === null ? "your" : `${holder}'s`;
  return {
    title: `Remove "${label}"?`,
    detail: `The connected AI app using this coding agent key stops reaching ${whose} tasks on its next call. A removed key can't be brought back; ${holder === null ? "make a new one" : `${holder} can make a new one`} to connect again.`,
    confirm: "Remove key",
  };
}

/** Where a coding agent reaches the tasks: the host's public origin, else this client's, plus the path. */
function avalonTasksKeyAddress(origin: string): string {
  return new URL(AVALON_TASKS_KEY_PATH, origin).toString();
}

/** One way to set up a common coding agent: a command to run, or a file to add to. */
export interface AvalonTasksKeySetup {
  readonly agent: string;
  readonly where: string;
  readonly text: string;
}

/**
 * Ready-to-paste setup for each common coding agent, the key in the agent's own config. Shapes:
 * `claude mcp add --help` (2.1); Antigravity's `~/.gemini/config/mcp_config.json`; Codex's
 * `config.toml` (`http_headers`), since `codex mcp add` can only name an environment variable;
 * OpenCode's `~/.config/opencode/opencode.json` (`type: "remote"`); and Cursor's `mcp.json`.
 */
function avalonTasksKeySetups(address: string, secret: string): readonly AvalonTasksKeySetup[] {
  return [
    {
      agent: "Claude Code",
      where: "Run in a terminal:",
      text: `claude mcp add --transport http --scope user ${SERVER_NAME} ${address} --header "Authorization: Bearer ${secret}"`,
    },
    {
      agent: "Antigravity (agy)",
      where: "Add to ~/.gemini/config/mcp_config.json, beside any servers already there:",
      text: JSON.stringify(
        {
          mcpServers: {
            [SERVER_NAME]: { url: address, headers: { Authorization: `Bearer ${secret}` } },
          },
        },
        null,
        2,
      ),
    },
    {
      agent: "Codex",
      where: "Add these lines to the end of ~/.codex/config.toml, then start a new Codex session:",
      text: `[mcp_servers.${SERVER_NAME}]\nurl = "${address}"\nhttp_headers = { "Authorization" = "Bearer ${secret}" }`,
    },
    {
      agent: "OpenCode",
      where: "Add to ~/.config/opencode/opencode.json, beside any servers already there:",
      text: JSON.stringify(
        {
          mcp: {
            [SERVER_NAME]: {
              type: "remote",
              url: address,
              headers: { Authorization: `Bearer ${secret}` },
            },
          },
        },
        null,
        2,
      ),
    },
    {
      agent: "Cursor",
      where: "Add to ~/.cursor/mcp.json, beside any servers already there:",
      text: JSON.stringify(
        {
          mcpServers: {
            [SERVER_NAME]: { url: address, headers: { Authorization: `Bearer ${secret}` } },
          },
        },
        null,
        2,
      ),
    },
    {
      agent: "Another MCP client",
      where: "Add a remote MCP server (Streamable HTTP) at the address, with this header:",
      text: `Authorization: Bearer ${secret}`,
    },
  ];
}

/** The address a coding agent uses, and the note on it: the host's own, else this client's. */
function avalonTasksKeyWhere(where: {
  /** The address the host says anyone reaches it by; absent when it knows none. */
  readonly origin?: string | undefined;
  readonly httpBaseUrl: string;
  readonly device: AvalonDevice;
}) {
  const address = avalonTasksKeyAddress(where.origin ?? where.httpBaseUrl);
  const host = new URL(address).hostname;
  return {
    address,
    addressNote: avalonIsLocalOnlyHost(host)
      ? AVALON_TASKS_KEYS_COPY.localOnly
      : where.device === "phone" && where.origin === undefined
        ? AVALON_TASKS_KEYS_COPY.phoneAddress
        : null,
  };
}

/** The once-only panel after a key is made: what it is, where it goes, and how to set it up. */
export function avalonTasksKeyMade(made: {
  readonly key: AvalonTasksKey;
  readonly secret: string;
  readonly origin?: string | undefined;
  readonly httpBaseUrl: string;
  readonly device: AvalonDevice;
}) {
  const { address, addressNote } = avalonTasksKeyWhere(made);
  const reach = avalonTasksKeyReachOf(made.key);
  return {
    title: AVALON_TASKS_KEYS_COPY.madeTitle(made.key.label),
    reach: AVALON_TASKS_KEY_REACH_LABELS[reach],
    lines: [
      AVALON_TASKS_KEYS_COPY.once,
      ...(reach === "tasks"
        ? [AVALON_TASKS_KEYS_COPY.tasksCan]
        : [AVALON_TASKS_KEYS_COPY.can, AVALON_TASKS_KEYS_COPY.cannot]),
      `${expiresText(new Date(made.key.expiresAt), new Date(made.key.createdAt))}. Make a new key then to keep going.`,
    ],
    secret: made.secret,
    address,
    addressNote,
    setups: avalonTasksKeySetups(address, made.secret),
  };
}

/** The address and setup lines a person's own section always shows, the key left to fill. */
export function avalonTasksKeyGuide(where: {
  readonly origin?: string | undefined;
  readonly httpBaseUrl: string | null;
  readonly device: AvalonDevice;
}) {
  const base = where.origin ?? where.httpBaseUrl;
  if (base === null) return null;
  const { address, addressNote } = avalonTasksKeyWhere({ ...where, httpBaseUrl: base });
  return { address, addressNote, setups: avalonTasksKeySetups(address, AVALON_TASKS_KEY_STAND_IN) };
}
