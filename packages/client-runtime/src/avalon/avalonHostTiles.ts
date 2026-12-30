import type { AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { AvalonHostSpaceView } from "./avalonHostCare.ts";
import { AVALON_HOST_STATE_LABELS } from "./avalonHostStatus.ts";

const TILES = [
  { area: "disk_space", title: msg("Space") },
  { area: "backup", title: msg("Backups") },
  { area: "provider_plan", title: msg("AI accounts") },
  { area: "agents", title: msg("Agents") },
  { area: "connections", title: msg("Connections") },
] as const satisfies ReadonlyArray<{
  readonly area: AvalonHostStatusRow["area"];
  readonly title: unknown;
}>;

export interface AvalonHostTile {
  readonly area: (typeof TILES)[number]["area"];
  readonly title: string;
  readonly state: AvalonHostStatusRow["state"];
  /** One or two words: how full the disk is, or the state. */
  readonly word: string;
}

const WORST = ["ok", "needs_attention", "failing"] as const;
const SPACE_STATE = { ok: "ok", low: "needs_attention", out: "failing" } as const;

/** The computer at a glance, in one fixed order. An area this computer doesn't report has no tile. */
export function avalonHostTiles(
  rows: ReadonlyArray<AvalonHostStatusRow>,
  space: Pick<AvalonHostSpaceView, "level" | "used"> | null,
  resolve: M = mSource,
): ReadonlyArray<AvalonHostTile> {
  return TILES.flatMap(({ area, title }): ReadonlyArray<AvalonHostTile> => {
    const row = rows.find((item) => item.area === area);
    if (row === undefined) return [];
    if (area !== "disk_space" || space === null)
      return [
        {
          area,
          title: resolve(title),
          state: row.state,
          word: resolve(AVALON_HOST_STATE_LABELS[row.state]),
        },
      ];
    // The two reads can land a minute apart: the tile never looks better than the section below it.
    const state =
      WORST[Math.max(WORST.indexOf(row.state), WORST.indexOf(SPACE_STATE[space.level]))] ??
      row.state;
    return [
      {
        area,
        title: resolve(title),
        state,
        word: resolve(msg`${{ percent: Math.round(space.used * 100) }}% used`),
      },
    ];
  });
}
