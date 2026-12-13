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
const TabsJson = Schema.fromJsonString(KinSpaceSetBarInput.fields.tabs);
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

const visible = (spaces: Spaces, bar: KinSpaceBar, shell?: KinShell) => {
  // A built-in key is safe even while switched off. A list or space id can itself be private.
  const offered = (tab: string, team: boolean) => {
    if (tab.startsWith("list:"))
      return shell?.sections.some((section) => section.id === tab && section.on) === true;
    if (!tab.startsWith("space:")) return true;
    const id = tab.slice(6);
    return spaces.some(
      (space) =>
        space.id === id &&
        !space.archived &&
        (!team || Object.hasOwn(KIN_SPACE_PRESETS, id) || space.shared),
    );
  };
  const choice = (value: KinSpaceBar["team"], team: boolean) => ({
    rev: value.rev,
    tabs: value.tabs?.filter((tab) => offered(tab, team)) ?? null,
  });
  return {
    bar: { team: choice(bar.team, true), personal: choice(bar.personal, false) },
    offered,
  };
};

export const forViewer = Effect.fn("KinSpaces.barForViewer")(function* (
  person: PersonIdentity,
  spaces: Spaces,
) {
  const { orgId, personId } = person;
  const bar = yield* read(person);
  const hasList = [bar.team, bar.personal].some((choice) =>
    choice.tabs?.some((tab) => tab.startsWith("list:")),
  );
  if (!hasList) return visible(spaces, bar).bar;
  const owner = yield* ownerLevel(orgId, personId);
  const shell = yield* shellFor(orgId, owner ? KIN_OWNER_LEVEL : viewerOfPeople([personId]));
  return visible(spaces, bar, shell).bar;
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
  const { bar, offered } = visible(spaces, held, shell);
  const places = owner ? null : yield* placesOf(orgId, personId);
  for (const tab of tabs ?? []) {
    if (!offered(tab, team)) return yield* unavailable;
    // Resetting and then editing before Save starts from the team order, even over an override.
    if (bar[scope].tabs?.includes(tab) || bar.team.tabs?.includes(tab)) continue;
    if (tab === "clients" || tab === "money" || tab === "deals") {
      const allowed = places === null || (tab === "deals" ? places.clients : places.reaches[tab]);
      if (!allowed || !sectionOn(shell, tab)) return yield* unavailable;
    }
  }
  const sql = yield* SqlClient.SqlClient;
  const next = { rev: rev + 1, tabs };
  yield* sql`INSERT INTO kin_space_bars (org_id, audience, rev, tabs_json)
    VALUES (${orgId}, ${team ? "team" : `person:${personId}`}, ${next.rev}, ${yield* encode(tabs)})
    ON CONFLICT (org_id, audience) DO UPDATE SET rev = excluded.rev, tabs_json = excluded.tabs_json`;
  yield* (yield* KinRefreshObserver).touch(orgId, "shell");
  return { ...bar, [scope]: next };
});
