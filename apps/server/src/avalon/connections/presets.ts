import type {
  AvalonConnectionField,
  AvalonConnectionPreset,
  AvalonConnectionReach,
  AvalonConnectionService,
} from "@t3tools/contracts/avalonConnections";

import { googleMail } from "./Google.ts";
import { microsoftMail } from "./Microsoft.ts";
import { readyService } from "./readyServices.ts";

/** A preset Avalon can add today: a remote MCP server that takes a key as a bearer token. */
type KeyPreset = {
  readonly label: string;
  readonly purpose?: string;
  readonly url: string;
  readonly reach: AvalonConnectionReach;
  readonly setup: string;
};

// Presets reach only the vendor that already holds the owner's data, so they are `closed`.
const KEY_PRESETS: Partial<Record<AvalonConnectionPreset, KeyPreset>> = {
  posthog: {
    label: "PostHog",
    purpose: "How people use your product",
    url: "https://mcp.posthog.com/mcp",
    reach: "closed",
    setup:
      "In PostHog: Settings → Personal API keys → New key, preset MCP Server, choose the project.",
  },
};

/**
 * A preset the owner connects by signing in at the service. `remote` ones are MCP servers whose
 * sign-in Avalon discovers; `url: null` means the owner's own address, which is itself a secret.
 * Google and Microsoft are Avalon's own mail tools, signed in with a client the owner made there.
 */
type SignInPreset = {
  readonly label: string;
  readonly purpose?: string;
  readonly kind: "remote" | "builtin";
  readonly url: string | null;
  readonly host: string;
  readonly fields: ReadonlyArray<AvalonConnectionField>;
  readonly setup: string;
};

const SIGN_IN_PRESETS: Partial<Record<AvalonConnectionPreset, SignInPreset>> = {
  sentry: {
    label: "Sentry",
    purpose: "Errors in your apps",
    kind: "remote",
    url: "https://mcp.sentry.dev/mcp",
    host: "mcp.sentry.dev",
    fields: ["org"],
    setup: "Sign in to Sentry. Name an organization to keep agents to it, or leave it empty.",
  },
  zoho_books: {
    label: "Zoho Books",
    purpose: "Invoices, bills and accounts",
    kind: "remote",
    url: null,
    host: "zohomcp.com",
    fields: ["secretUrl"],
    setup:
      "In Zoho MCP: create a server, add Zoho Books and the tools agents may use, then copy its server address here and sign in.",
  },
  google: {
    label: googleMail.name,
    kind: "builtin",
    url: null,
    host: "googleapis.com",
    fields: [],
    setup: "Mail and calendar. Nothing is sent until you say yes on its card.",
  },
  microsoft: {
    label: microsoftMail.name,
    kind: "builtin",
    url: null,
    host: "graph.microsoft.com",
    fields: [],
    setup:
      "Outlook mail and calendar, for a work or school account or an outlook.com one. Nothing is sent until you say yes on its card.",
  },
};

// An id comes from outside, so an inherited name such as `constructor` finds nothing.
const own = <V>(table: Partial<Record<AvalonConnectionPreset, V>>, service: string) =>
  Object.hasOwn(table, service) ? table[service as AvalonConnectionPreset] : undefined;

/** How `service` is added with a key, or undefined when it signs in or isn't known. */
export const keyPreset = (service: string): KeyPreset | undefined => {
  const ready = readyService(service);
  if (ready === undefined) return own(KEY_PRESETS, service);
  return ready.key
    ? { label: ready.label, url: ready.url, reach: ready.reach ?? "closed", setup: "" }
    : undefined;
};

/** How `service` signs in, or undefined when it takes a key or isn't known. */
export const signInPreset = (service: string): SignInPreset | undefined => {
  const ready = readyService(service);
  if (ready === undefined) return own(SIGN_IN_PRESETS, service);
  return ready.key ? undefined : remoteSignIn(ready.label, ready.url);
};

/** A remote server at a known address that signs in with nothing to type first. */
export const remoteSignIn = (label: string, url: string): SignInPreset => ({
  label,
  kind: "remote",
  url,
  host: new URL(url).host,
  fields: [],
  setup: "",
});

/** What the Add sheet lists before the ready services: every preset, and a custom server. */
export const SERVICES: ReadonlyArray<AvalonConnectionService> = [
  ...Object.entries(KEY_PRESETS).map(([service, preset]) => ({
    service: service as AvalonConnectionPreset,
    label: preset.label,
    ...(preset.purpose === undefined ? {} : { purpose: preset.purpose }),
    available: true,
    setup: preset.setup,
    connect: "key" as const,
    fields: ["key" as const],
    needsSetup: false,
  })),
  ...Object.entries(SIGN_IN_PRESETS).map(([service, preset]) => ({
    service: service as AvalonConnectionPreset,
    label: preset.label,
    ...(preset.purpose === undefined ? {} : { purpose: preset.purpose }),
    available: true,
    setup: preset.setup,
    connect: "sign_in" as const,
    fields: preset.fields,
    needsSetup: false,
  })),
  {
    service: "custom",
    label: "Another service",
    purpose: "Any other, by its address",
    available: true,
    setup: "Paste the address the service gives for connecting AI tools. It may call it an MCP server URL.",
    connect: "key",
    fields: ["url", "key"],
    needsSetup: false,
  },
];

/** The redirect every service sends the browser back to: Avalon Flow's static sign-in return page, served from infra/avalon-sign-in. */
export const DEFAULT_SIGN_IN_ADDRESS = "https://signin.avalonflow.app/oauth/callback/";

/** A custom server can reach anywhere until the owner says it only talks to its own vendor. */
export const CUSTOM_REACH: AvalonConnectionReach = "open";
export const DEFAULT_KEY_HEADER = "authorization";

/** A key as the header carries it: a bare key in `Authorization` is sent as a bearer token. */
export const keyHeaderValue = (header: string, key: string) =>
  header.toLowerCase() === DEFAULT_KEY_HEADER && !/^\w+\s/.test(key) ? `Bearer ${key}` : key;
