import {
  KinChatError,
  KinSpaceSetBarInput,
  type KinSpaceBar,
  type KinShell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { sectionOn } from "../shell/KinShell.ts";
import { shellFor } from "../shell/listSections.ts";
import { KIN_OWNER_LEVEL, placesOf, viewerOfPeople } from "../work/teamView.ts";
import { KIN_SPACE_PRESETS } from "./presets.ts";

type Spaces = ReadonlyArray<{
  readonly id: string;
  readonly shared?: true;
  readonly archived?: true;
}>;
// Only the visible bar is limited to three. Keep the same tab validation for dormant pins.
const TabsJson = Schema.fromJsonString(
  Schema.NullOr(
    Schema.Array(KinSpaceSetBarInput.fields.tabs.members[0].value).check(Schema.isUnique()),
  ),
);
const decode = Schema.decodeUnknownEffect(TabsJson);
const encode = Schema.encodeEffect(TabsJson);
const valid = Schema.is(KinSpaceSetBarInput);
const unavailable = new KinChatError({
  reason: "invalid_state",
  message: "Choose up to three different places you can open.",
});

const read = Effect.fn("KinSpaces.readBar")(function* ({ orgId, personId }: PersonIdentity) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ audience: string; rev: number; json: string }>`
    SELECT audience, rev, tabs_json AS json FROM kin_space_bars
    WHERE org_id = ${orgId} AND audience IN ('team', ${`person:${personId}`})`;
  let team: KinSpaceBar["team"] = { rev: 0, tabs: null };
  let personal: KinSpaceBar["personal"] = { rev: 0, tabs: null };
  for (const row of rows) {
    const choice = { rev: row.rev, tabs: yield* decode(row.json) };
    if (row.audience === "team") team = choice;
    else personal = choice;
  }
  return { team, personal };
});

const visible = (spaces: Spaces, bar: KinSpaceBar, shell?: KinShell, deals = false) => {
  const offered = (tab: string, team: boolean) => {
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
        (!team || Object.hasOwn(KIN_SPACE_PRESETS, id) || space.shared),
    );
  };
  const choice = (value: KinSpaceBar["team"], team: boolean) => {
    const { rev, tabs } = value;
    if (!tabs) return { rev, tabs };
    const shown = tabs.filter((tab) => offered(tab, team)).slice(0, 3);
    // Older clients round-trip named team defaults even when switched off. Never let one
    // displace an available pin or expose a private Space or list id.
    const inherited = tabs
      .filter((tab) => !tab.includes(":") && bar.team.tabs?.includes(tab) && !shown.includes(tab))
      .slice(0, 3 - shown.length);
    return { rev, tabs: tabs.filter((tab) => shown.includes(tab) || inherited.includes(tab)) };
  };
  return { bar: { team: choice(bar.team, true), personal: choice(bar.personal, false) }, offered };
};

export const forViewer = Effect.fn("KinSpaces.barForViewer")(function* (
  person: PersonIdentity,
  spaces: Spaces,
) {
  const { orgId, personId } = person;
  const bar = yield* read(person);
  const needsShell = [bar.team, bar.personal].some((choice) =>
    choice.tabs?.some((tab) => tab.startsWith("list:") || tab === "deals"),
  );
  if (!needsShell) return visible(spaces, bar).bar;
  const owner = yield* ownerLevel(orgId, personId);
  const shell = yield* shellFor(orgId, owner ? KIN_OWNER_LEVEL : viewerOfPeople([personId]));
  const deals = sectionOn(shell, "deals") && (owner || (yield* placesOf(orgId, personId)).clients);
  return visible(spaces, bar, shell, deals).bar;
});

/** In the same transaction as the active membership and visible spaces reads. */
export const save = Effect.fn("KinSpaces.saveBar")(function* (
  person: PersonIdentity,
  spaces: Spaces,
  input: KinSpaceSetBarInput,
) {
  if (!valid(input)) return yield* unavailable;
  const { orgId, personId } = person;
  const { scope, tabs, rev } = input;
  const team = scope === "team";
  const owner = yield* ownerLevel(orgId, personId);
  if (team && !owner)
    return yield* new KinChatError({ reason: "not_allowed", message: REFUSAL_WORDS.ownerOnly });
  const held = yield* read(person);
  if (rev !== held[scope].rev)
    return yield* new KinChatError({
      reason: "conflict",
      message: "The bottom bar changed. Check the latest layout and try again.",
    });
  const shell = yield* shellFor(orgId, owner ? KIN_OWNER_LEVEL : viewerOfPeople([personId]));
  const deals = sectionOn(shell, "deals") && (owner || (yield* placesOf(orgId, personId)).clients);
  const { bar, offered } = visible(spaces, held, shell, deals);
  for (const tab of tabs ?? []) {
    if (!offered(tab, team) && !bar[scope].tabs?.includes(tab) && !bar.team.tabs?.includes(tab))
      return yield* unavailable;
  }
  // Missing from the editor is not an unpin. A reset (null) alone discards the override.
  const pending =
    held[scope].tabs?.filter(
      (tab) => !tabs?.includes(tab) && (!offered(tab, team) || !bar[scope].tabs?.includes(tab)),
    ) ?? [];
  const sql = yield* SqlClient.SqlClient;
  const next = { rev: rev + 1, tabs: tabs && [...tabs, ...pending] };
  yield* sql`INSERT INTO kin_space_bars (org_id, audience, rev, tabs_json)
    VALUES (${orgId}, ${team ? "team" : `person:${personId}`}, ${next.rev}, ${yield* encode(next.tabs)})
    ON CONFLICT (org_id, audience) DO UPDATE SET rev = excluded.rev, tabs_json = excluded.tabs_json`;
  yield* (yield* KinRefreshObserver).touch(orgId, "shell");
  return visible(spaces, { ...held, [scope]: next }, shell, deals).bar;
});
