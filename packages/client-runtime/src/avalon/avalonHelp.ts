import { parseAvalonSupportContact, type AvalonAppHelp } from "@t3tools/contracts/avalonApp";
import { AvalonPersonAccess } from "@t3tools/contracts/avalonChat";
import { AvalonHostStatusArea, type AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

/** Settings › Get help, on web and phone. */
export const AVALON_HELP_COPY = {
  title: msg("Get help"),
  withContact: msg("Copy details and add them to your message."),
  noContact: msg("Copy details and send them to whoever set up Avalon Flow for your company."),
  openPage: msg("Open help page"),
  copy: msg("Copy details"),
  copied: msg("Copied"),
  copyFailed: msg(
    "Couldn't copy the details. Let this app use the clipboard, then copy them again.",
  ),
} as const;

export type AvalonHelpSurface = "web" | "desktop" | "iOS" | "Android";

/**
 * Everything the copied block may hold. Each field is checked against its own shape, so a
 * name, address, path or token passed by mistake prints as "unknown", never as itself.
 */
export interface AvalonHelpState {
  readonly surface: AvalonHelpSurface;
  readonly appVersion: string;
  readonly appCommit: string | null | undefined;
  readonly help: Pick<AvalonAppHelp, "hostVersion" | "hostCommit" | "migrationLevel"> | null;
  readonly access: AvalonPersonAccess | null | undefined;
  /** Null when this person can't read the host's status (a member) or it hasn't loaded. */
  readonly status: ReadonlyArray<Pick<AvalonHostStatusRow, "area" | "state">> | null;
}

const VERSION = /^\d{1,6}(?:\.\d{1,6}){0,3}(?:-[a-z\d.]{1,20})?$/i;
const COMMIT = /^[\da-f]{7,64}$/i;
const STATES: ReadonlySet<string> = new Set(["ok", "needs_attention", "failing"]);
const isArea = Schema.is(AvalonHostStatusArea);
const isAccess = Schema.is(AvalonPersonAccess);
const SURFACES: ReadonlySet<string> = new Set(["web", "desktop", "iOS", "Android"]);

const version = (value: string | null | undefined) =>
  value != null && VERSION.test(value) ? value : "unknown";
const commit = (value: string | null | undefined) =>
  value != null && COMMIT.test(value) ? value.slice(0, 12) : "unknown";

/** The plain-text block Copy details puts on the clipboard. English: it is for whoever helps. */
export function avalonHelpDetails(state: AvalonHelpState): string {
  const level = state.help?.migrationLevel;
  const tags = (state.status ?? [])
    .filter((row) => isArea(row.area) && STATES.has(row.state))
    .map((row) => `${row.area}:${row.state}`);
  return [
    "Avalon Flow details",
    `App: ${SURFACES.has(state.surface) ? state.surface : "unknown"} ${version(state.appVersion)}, commit ${commit(state.appCommit)}`,
    `Host: ${version(state.help?.hostVersion)}, commit ${commit(state.help?.hostCommit)}`,
    `Migration level: ${Number.isSafeInteger(level) ? level : "unknown"}`,
    `Access: ${isAccess(state.access) ? (state.access === "member" ? "teammate" : "owner") : "unknown"}`,
    `Host care: ${state.status === null ? "not shown" : tags.length === 0 ? "none" : tags.join(" ")}`,
  ].join("\n");
}

/**
 * The contact Get help offers, checked again here so no other kind of link is ever opened;
 * null when the host has none.
 */
export function avalonHelpContact(help: Pick<AvalonAppHelp, "support"> | null) {
  const { email, url } = parseAvalonSupportContact({
    email: help?.support.email ?? undefined,
    url: help?.support.url ?? undefined,
  });
  if (email === null && url === null) return null;
  return { email, mailto: email === null ? null : `mailto:${email}`, url };
}
