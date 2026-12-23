import {
  AvalonChatError,
  AvalonSpaceSetBarInput,
  avalonBarIsFixedTab,
  avalonBarNormalizeTabs,
  type AvalonSpaceBar,
  type AvalonShell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { sectionOn } from "../shell/AvalonShell.ts";
import { shellFor } from "../shell/listSections.ts";
import { AVALON_OWNER_LEVEL, placesOf, viewerOfPeople } from "../work/teamView.ts";
import { AVALON_SPACE_PRESETS } from "./presets.ts";

type Spaces = ReadonlyArray<{
  readonly id: string;
  readonly shared?: true;
  readonly archived?: true;
}>;
// Only the visible bar is limited to three. Keep the same tab validation for dormant pins.
const TabSchema = AvalonSpaceSetBarInput.fields.tabs.members[0].value;
const isBarTab = Schema.is(TabSchema);
const RawTabsJson = Schema.fromJsonString(Schema.NullOr(Schema.Array(Schema.Unknown)));
const decodeRaw = Schema.decodeUnknownOption(RawTabsJson);
const TabsJson = Schema.fromJsonString(
  Schema.NullOr(Schema.Array(TabSchema).check(Schema.isUnique())),
);
const decode = Schema.decodeUnknownEffect(TabsJson);
const encode = Schema.encodeEffect(TabsJson);
const valid = Schema.is(AvalonSpaceSetBarInput);
const unavailable = new AvalonChatError({
  reason: "invalid_state",
  message: "Choose up to three different places you can open.",
});

const read = Effect.fn("AvalonSpaces.readBar")(function* ({ orgId, personId }: PersonIdentity) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ audience: string; rev: number; json: string }>`
    SELECT audience, rev, tabs_json AS json FROM avalon_space_bars
    WHERE org_id = ${orgId} AND audience IN ('team', ${`person:${personId}`})`;
  let team: AvalonSpaceBar["team"] = { rev: 0, tabs: null };
  let personal: AvalonSpaceBar["personal"] = { rev: 0, tabs: null };
  for (const row of rows) {
    const choice = { rev: row.rev, tabs: yield* decode(row.json) };
    if (row.audience === "team") team = choice;
    else personal = choice;
  }
  return { team, personal };
});

const visible = (spaces: Spaces, bar: AvalonSpaceBar, shell?: AvalonShell, deals = false) => {
  const offered = (tab: string, team: boolean) => {
    if (avalonBarIsFixedTab(tab)) return true;
    if (tab.startsWith("list:"))
      return shell?.sections.some((section) => section.id === tab && section.on) === true;
    if (tab === "deals") return deals;
    if (tab === "money" || tab === "clients") return spaces.some(({ id }) => id === tab);
    if (!tab.startsWith("space:")) return true;
    const id = tab.slice(6);
    return spaces.some(
      (space) =>
        space.id === id &&
        !space.archived &&
        (!team || Object.hasOwn(AVALON_SPACE_PRESETS, id) || space.shared),
    );
  };
  const choice = (value: AvalonSpaceBar["team"], team: boolean) => {
    const { rev, tabs } = value;
    if (!tabs) return { rev, tabs };
    const source = tabs.some(avalonBarIsFixedTab) ? avalonBarNormalizeTabs(tabs) : tabs;
    const shown = source
      .filter((tab) => !avalonBarIsFixedTab(tab) && offered(tab, team))
      .slice(0, 3);
    // Older clients round-trip named team defaults even when switched off. Never let one
    // displace an available pin or expose a private Space or list id.
    const inherited = source
      .filter(
        (tab) =>
          !avalonBarIsFixedTab(tab) &&
          !tab.includes(":") &&
          bar.team.tabs?.includes(tab) &&
          !shown.includes(tab),
      )
      .slice(0, 3 - shown.length);
    return {
      rev,
      tabs: source.filter(
        (tab) => avalonBarIsFixedTab(tab) || shown.includes(tab) || inherited.includes(tab),
      ),
    };
  };
  return { bar: { team: choice(bar.team, true), personal: choice(bar.personal, false) }, offered };
};

const readLenient = Effect.fn("AvalonSpaces.readBarLenient")(function* ({
  orgId,
  personId,
}: PersonIdentity) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ audience: string; rev: number; json: string }>`
    SELECT audience, rev, tabs_json AS json FROM avalon_space_bars
    WHERE org_id = ${orgId} AND audience IN ('team', ${`person:${personId}`})`;
  let team: AvalonSpaceBar["team"] = { rev: 0, tabs: null };
  let personal: AvalonSpaceBar["personal"] = { rev: 0, tabs: null };
  let skipped = 0;
  for (const row of rows) {
    const parsed = decodeRaw(row.json);
    if (Option.isNone(parsed)) {
      skipped += 1;
      continue;
    }
    let tabs: Array<typeof TabSchema.Type> | null = null;
    if (parsed.value !== null) {
      const seen = new Set<typeof TabSchema.Type>();
      tabs = [];
      for (const item of parsed.value) {
        if (isBarTab(item) && !seen.has(item)) {
          seen.add(item);
          tabs.push(item);
        } else {
          skipped += 1;
        }
      }
    }
    const choice = { rev: row.rev, tabs };
    if (row.audience === "team") team = choice;
    else personal = choice;
  }
  return { bar: { team, personal }, skipped };
});

const filterForViewer = Effect.fn("AvalonSpaces.filterBarForViewer")(function* (
  person: PersonIdentity,
  spaces: Spaces,
  bar: AvalonSpaceBar,
) {
  const { orgId, personId } = person;
  const needsShell = [bar.team, bar.personal].some((choice) =>
    choice.tabs?.some((tab) => tab.startsWith("list:") || tab === "deals"),
  );
  if (!needsShell) return visible(spaces, bar).bar;
  const owner = yield* ownerLevel(orgId, personId);
  const shell = yield* shellFor(orgId, owner ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]));
  const deals = sectionOn(shell, "deals") && (owner || (yield* placesOf(orgId, personId)).clients);
  return visible(spaces, bar, shell, deals).bar;
});

export const forViewer = Effect.fn("AvalonSpaces.barForViewer")(function* (
  person: PersonIdentity,
  spaces: Spaces,
) {
  return yield* filterForViewer(person, spaces, yield* read(person));
});

/** Export-only lenient bar read: skips unknown/corrupt pins and counts them without failing the section. */
export const forViewerExport = Effect.fn("AvalonSpaces.barForViewerExport")(function* (
  person: PersonIdentity,
  spaces: Spaces,
) {
  const { bar, skipped } = yield* readLenient(person);
  return { bar: yield* filterForViewer(person, spaces, bar), skipped };
});

/** In the same transaction as the active membership and visible spaces reads. */
export const save = Effect.fn("AvalonSpaces.saveBar")(function* (
  person: PersonIdentity,
  spaces: Spaces,
  input: AvalonSpaceSetBarInput,
) {
  if (!valid(input)) return yield* unavailable;
  const { orgId, personId } = person;
  const { scope, tabs, rev } = input;
  const team = scope === "team";
  const owner = yield* ownerLevel(orgId, personId);
  if (team && !owner)
    return yield* new AvalonChatError({ reason: "not_allowed", message: REFUSAL_WORDS.ownerOnly });
  const held = yield* read(person);
  if (rev !== held[scope].rev)
    return yield* new AvalonChatError({
      reason: "conflict",
      message: "The bottom bar changed. Check the latest layout and try again.",
    });
  const shell = yield* shellFor(orgId, owner ? AVALON_OWNER_LEVEL : viewerOfPeople([personId]));
  const deals = sectionOn(shell, "deals") && (owner || (yield* placesOf(orgId, personId)).clients);
  const { bar, offered } = visible(spaces, held, shell, deals);
  const normalized =
    tabs !== null && tabs.some(avalonBarIsFixedTab) ? avalonBarNormalizeTabs(tabs) : tabs;
  for (const tab of normalized ?? []) {
    if (!offered(tab, team) && !bar[scope].tabs?.includes(tab) && !bar.team.tabs?.includes(tab))
      return yield* unavailable;
  }
  // Missing from the editor is not an unpin. A reset (null) alone discards the override.
  const pending =
    held[scope].tabs?.filter(
      (tab) =>
        !avalonBarIsFixedTab(tab) &&
        !normalized?.includes(tab) &&
        (!offered(tab, team) || !bar[scope].tabs?.includes(tab)),
    ) ?? [];
  const sql = yield* SqlClient.SqlClient;
  const next = { rev: rev + 1, tabs: normalized && [...normalized, ...pending] };
  yield* sql`INSERT INTO avalon_space_bars (org_id, audience, rev, tabs_json)
    VALUES (${orgId}, ${team ? "team" : `person:${personId}`}, ${next.rev}, ${yield* encode(next.tabs)})
    ON CONFLICT (org_id, audience) DO UPDATE SET rev = excluded.rev, tabs_json = excluded.tabs_json`;
  yield* (yield* AvalonRefreshObserver).touch(orgId, "shell");
  return visible(spaces, { ...held, [scope]: next }, shell, deals).bar;
});
