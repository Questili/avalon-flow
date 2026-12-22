/**
 * Cold-open dock snapshot for mobile: caches the exact pinned bottom-bar tabs (including custom
 * `space:*` tabs) along with their last known titles and icons per host, so frame 0 renders the
 * real 5-tab bar before network probe and Spaces list finish loading.
 */

import type { KinSpaceIcon } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { KinDockTab } from "./kinJoin.ts";
import { kinDockShown } from "./kinNavigation.ts";

const LegacyDockTabsSchema = Schema.Array(
  Schema.Literals(["chats", "tasks", "money", "clients", "files", "docs"]),
);

const SpaceIconLiteralSchema = Schema.Literals([
  "tasks",
  "money",
  "clients",
  "projects",
  "prospects",
  "stamp",
  "wrench",
  "calendar",
  "clipboard",
  "layers",
  "briefcase",
  "heart",
  "package",
  "flag",
]);

export const KinCachedDockV2Schema = Schema.Struct({
  v: Schema.Literal(2),
  tabs: Schema.Array(Schema.String),
  titles: Schema.Record(Schema.String, Schema.String),
  icons: Schema.Record(Schema.String, SpaceIconLiteralSchema),
});

export const KinCachedDockStoredSchema = Schema.Union([
  KinCachedDockV2Schema,
  LegacyDockTabsSchema,
]);

export type KinCachedDockStored = typeof KinCachedDockStoredSchema.Type;

export interface KinCachedDockSnapshot {
  readonly tabs: readonly KinDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: Readonly<Record<string, KinSpaceIcon>>;
}

function isValidDockTab(raw: string): raw is KinDockTab {
  if (
    raw === "chats" ||
    raw === "tasks" ||
    raw === "money" ||
    raw === "clients" ||
    raw === "files" ||
    raw === "deals"
  ) {
    return true;
  }
  return raw.startsWith("space:") && raw.length > "space:".length;
}

/** Normalizes either the legacy built-in array or the v2 snapshot into a clean cached dock. */
export function normalizeKinCachedDock(
  stored: KinCachedDockStored | null | undefined,
): KinCachedDockSnapshot | null {
  if (stored == null) return null;
  if (!("v" in stored)) {
    const tabs: KinDockTab[] = [];
    for (const raw of stored) {
      const mapped: KinDockTab = raw === "docs" ? "files" : raw;
      if (!tabs.includes(mapped)) tabs.push(mapped);
    }
    return tabs.length === 0 ? null : { tabs, titles: {}, icons: {} };
  }
  const tabs: KinDockTab[] = [];
  for (const raw of stored.tabs) {
    const mapped = raw === "docs" ? "files" : raw;
    if (isValidDockTab(mapped) && !tabs.includes(mapped)) tabs.push(mapped);
  }
  if (tabs.length === 0) return null;
  const titles: Record<string, string> = {};
  const icons: Record<string, KinSpaceIcon> = {};
  for (const tab of tabs) {
    const title = stored.titles[tab];
    if (typeof title === "string" && title.length > 0) titles[tab] = title;
    const icon = stored.icons[tab];
    if (icon !== undefined) icons[tab] = icon;
  }
  return { tabs, titles, icons };
}

/** Builds a v2 persisted payload from the current live dock, preserving custom Space titles/icons. */
export function buildKinCachedDock(input: {
  readonly tabs: readonly KinDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: Readonly<Record<string, KinSpaceIcon>>;
}): typeof KinCachedDockV2Schema.Type {
  const tabs: string[] = [];
  const titles: Record<string, string> = {};
  const icons: Record<string, KinSpaceIcon> = {};
  for (const tab of input.tabs) {
    if (!tabs.includes(tab)) tabs.push(tab);
    const title = input.titles[tab];
    if (typeof title === "string" && title.length > 0) titles[tab] = title;
    const icon = input.icons[tab];
    if (icon !== undefined) icons[tab] = icon;
  }
  return { v: 2, tabs, titles, icons };
}

/** Stable comparison key so device storage only writes when the bar actually changes. */
export function kinCachedDockKey(snapshot: KinCachedDockSnapshot | null | undefined): string {
  if (snapshot == null) return "";
  return JSON.stringify({
    tabs: snapshot.tabs,
    titles: snapshot.tabs.map((tab) => snapshot.titles[tab] ?? ""),
    icons: snapshot.tabs.map((tab) => snapshot.icons[tab] ?? ""),
  });
}

/**
 * Resolves the bar to render right now: live once the host has answered, otherwise the cached
 * snapshot (including custom Spaces, titles, and icons) so cold open never collapses to Chats-only.
 */
export function resolveKinColdOpenDock(input: {
  readonly liveTabs: readonly KinDockTab[] | null;
  readonly liveTitles?: Readonly<Record<string, string>>;
  readonly liveIcons?: Readonly<Record<string, KinSpaceIcon>>;
  readonly cached: KinCachedDockSnapshot | null;
}): {
  readonly tabs: readonly KinDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: Readonly<Record<string, KinSpaceIcon>>;
  readonly known: boolean;
} {
  const shown = kinDockShown<KinDockTab>({
    live: input.liveTabs,
    cached: input.cached?.tabs ?? null,
  });
  if (input.liveTabs !== null) {
    return {
      tabs: shown.tabs,
      titles: input.liveTitles ?? {},
      icons: input.liveIcons ?? {},
      known: true,
    };
  }
  return {
    tabs: shown.tabs,
    titles: input.cached?.titles ?? {},
    icons: input.cached?.icons ?? {},
    known: false,
  };
}
