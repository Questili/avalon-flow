import { fixture, type ReadSurface } from "./read-states.ts";

export function staleAfterDisconnect(
  surface: ReadSurface,
  visibleRow: string,
  covers: ReadonlyArray<string>,
  exact = true,
) {
  const offline = "Offline.";
  return fixture({
    id: `work.${surface.name}.stale`,
    title: `${surface.title} keeps its last rows after disconnection`,
    covers,
    as: "owner",
    open: surface.open,
    beforeApply: { marker: { text: visibleRow }, retain: true },
    setup: (sim) => sim.offline(60_000),
    marker: exact
      ? { text: `${offline} Showing the last update.` }
      : { text: offline, startsWith: true },
    settle: "idle",
  });
}
