// pages.ts: draws the pages a Space's own examples lead to, as each role would see them. A page the
// app can't send to a screen shows nobody anything, so it is found here and not after publishing.
import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import { AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { peopleIn, playInto, storiesOf } from "../build/played.ts";
import { alsoIn, type Def } from "../lang.ts";
import { heldIn, offeredIn } from "../roles.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { drawPage } from "../service/pageBuilder.ts";
import type { Source, Who } from "../types.ts";
import { holding } from "./stories.ts";

const ORG = "check";
/** Records of one kind whose own page is drawn. */
const RECORDS = 3;
/** People tried for each role, to find one who has records there. */
const PEOPLE = 12;
const fault = (what: string, cause: Cause.Cause<unknown>) =>
  `${what} can't be shown. This is a fault in the app, not in the Space. ${Cause.pretty(cause).split("\n    at ")[0]!.slice(0, 300)}`;
const send = Schema.encodeEffect(AvalonEnginePageView);

type Draw = (
  who: Who,
  ask: { readonly screen?: string; readonly record?: string },
) => Exit.Exit<AvalonEnginePageView | undefined, unknown>;
const rowsIn = (draw: Draw, who: Who, screens: ReadonlyArray<string>) =>
  (screens.length > 0 ? screens.map((screen) => ({ screen })) : [{}])
    .map((ask) => draw(who, ask))
    .reduce((sum, page) => {
      const blocks = Exit.isSuccess(page) ? (page.value?.blocks ?? []) : [];
      return sum + blocks.reduce((n, one) => n + (one._tag === "list" ? one.count : 0), 0);
    }, 0);

/** Someone in the examples holding just this role: whoever has the most to see on its first pages. */
const holderOf = (
  draw: Draw,
  def: Def,
  role: string,
  people: ReadonlyArray<string>,
  screens: ReadonlyArray<string>,
): Who => {
  const roles = [role, ...alsoIn(def, role)].map((one) => heldIn(def.space, one));
  const said = holding(def, role);
  return (said.length > 0 ? said : people)
    .map((id): Who => ({ id, owner: false, roles }))
    .map((who) => ({ who, rows: rowsIn(draw, who, screens) }))
    .reduce((best, one) => (one.rows > best.rows ? one : best)).who;
};

export function undrawn(
  sources: ReadonlyArray<Source>,
  defs: ReadonlyArray<Def>,
): ReadonlyArray<{ readonly at: string; readonly say: string }> {
  const found: Array<{ readonly at: string; readonly say: string }> = [];
  for (const def of defs) {
    const examples = storiesOf(def, defs);
    const example = examples.at(-1);
    if (example === undefined) continue;
    const today = String(example.steps.findLast((step) => step.day)?.day ?? example.today);
    const day = today.slice(0, 10);
    const home = AVALON_DEFAULT_HOME_CURRENCY;
    const store = makeMemoryStore({ sources, today: () => day, home });
    const played = Effect.runSyncExit(playInto(store, ORG, { ...def, examples }, home));
    if (Exit.isFailure(played)) {
      found.push({ at: `${def.space}: examples`, say: fault("Its examples", played.cause) });
      continue;
    }
    const { c } = Effect.runSync(store.company(ORG));
    const draw: Draw = (who, ask) =>
      Effect.runSyncExit(
        drawPage(
          {
            store,
            org: ORG,
            who,
            today: day,
            home,
            people: (ids) => Effect.succeed(new Map(ids.map((id) => [id, id] as const))),
          },
          { space: def.space, ...ask },
        ),
      );
    const screens = Object.entries(def.screens ?? {}).flatMap(([name, one]) =>
      one?.of === undefined ? [name] : [],
    );
    const named = peopleIn(def, c).slice(0, PEOPLE);
    const everyone = named.length > 0 ? named : ["owner"];
    const people: ReadonlyArray<readonly [string, Who]> = [
      ["an owner", { id: everyone[0]!, owner: true, roles: [] }],
      ...offeredIn(def).map(
        (role) => [role, holderOf(draw, def, role, everyone, screens)] as const,
      ),
    ];
    const pages = [
      ...(screens.length > 0
        ? screens.map((screen) => ({ at: `screens.${screen}`, ask: { screen } }))
        : [{ at: "its first page", ask: {} }]),
      ...Object.keys(def.kinds ?? {}).flatMap((kind) =>
        Array.from({ length: RECORDS }, (_, i) => ({
          at: `kinds.${kind}`,
          ask: { record: `${kind}:${i + 1}` },
        })),
      ),
    ];
    const failed = new Set<string>();
    for (const { at, ask } of pages)
      for (const [name, who] of people) {
        if (failed.has(at)) break;
        const page = draw(who, ask);
        const drawn =
          Exit.isSuccess(page) && page.value !== undefined
            ? Effect.runSyncExit(send(page.value))
            : page;
        if (Exit.isFailure(drawn)) {
          failed.add(at);
          found.push({
            at: `${def.space}: ${at}`,
            say: fault(`This page, for ${name},`, drawn.cause),
          });
        }
      }
  }
  return found;
}
