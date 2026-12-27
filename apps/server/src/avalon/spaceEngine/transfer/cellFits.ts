import type { AvalonEngineTransferField } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { ownerZone } from "../../work/recordRows.ts";
import type { C } from "../lang.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { loadPeople, nameFinder } from "./matching.ts";
import { readCell } from "./readCell.ts";

export type Fits = (field: AvalonEngineTransferField, cell: string, header: string) => boolean;

/** Whether a cell could be a field's value, for telling what a column holds. */
export const cellFits = Effect.fn("SpaceTransfer.cellFits")(function* (
  asker: SpaceAsker,
  c: C,
  home: string,
) {
  const { country } = yield* companyFacts(asker.org);
  const zone = yield* ownerZone(asker.orgId);
  const team = yield* loadPeople(asker.orgId);
  const people = nameFinder(team, { left: Number.POSITIVE_INFINITY, missed: false });
  const fitsIn =
    (kind: string): Fits =>
    (field, cell, header) => {
      const def = c.kinds[kind]?.fields[field.name];
      return (
        def !== undefined &&
        (["dmy", "mdy"] as const).some(
          (dateFormat) =>
            !(
              "say" in
              readCell(def, field, cell, {
                header,
                zone,
                country,
                people,
                kept: undefined,
                currency: undefined,
                home,
                decimalMark: undefined,
                dateFormat,
                year: asker.today.slice(0, 4),
                // A bare count of days is one only where the column says so.
                guessing: !/\b(?:date|day|on)\b/i.test(header),
              })
            ),
        )
      );
    };
  return { country, zone, team, people, fitsIn };
});
