// pages.ts: draws the pages a Space's own examples lead to, as each role would see them. A page the
// app can't send to a screen shows nobody anything, so it is found here and not after publishing.
import { AVALON_DEFAULT_HOME_CURRENCY, AvalonEnginePageView } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { playInto, storiesOf } from "../build/played.ts";
import { alsoIn, type Def } from "../lang.ts";
import { heldIn, offeredIn } from "../roles.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { drawPage } from "../service/pageBuilder.ts";
import type { Source, Who } from "../types.ts";

const ORG = "check";
/** Records of one kind whose own page is drawn. */
const RECORDS = 3;
const fault = (what: string, cause: Cause.Cause<unknown>) =>
  `${what} can't be shown. This is a fault in the app, not in the Space. ${Cause.pretty(cause).split("\n    at ")[0]!.slice(0, 300)}`;
const send = Schema.encodeEffect(AvalonEnginePageView);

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
    const person = example.me ?? "owner";
    const people: ReadonlyArray<readonly [string, Who]> = [
      ["an owner", { id: person, owner: true, roles: [] }],
      ...offeredIn(def).map(
        (role) =>
          [
            role,
            {
              id: person,
              owner: false,
              roles: [role, ...alsoIn(def, role)].map((one) => heldIn(def.space, one)),
            },
          ] as const,
      ),
    ];
    const screens = Object.entries(def.screens ?? {}).filter(([, one]) => one?.of === undefined);
    const pages = [
      ...(screens.length > 0
        ? screens.map(([screen]) => ({ at: `screens.${screen}`, ask: { screen } }))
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
        const drawing = {
          store,
          org: ORG,
          who,
          today: day,
          home,
          people: (ids: ReadonlyArray<string>) =>
            Effect.succeed(new Map(ids.map((id) => [id, id] as const))),
        };
        const drawn = Effect.runSyncExit(
          drawPage(drawing, { space: def.space, ...ask }).pipe(
            Effect.flatMap((page) => (page === undefined ? Effect.void : send(page))),
          ),
        );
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
