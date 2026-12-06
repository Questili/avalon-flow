import { fixture, rule, type ReadSurface } from "./read-states.ts";

export function disconnectedFirstRead(surface: ReadSurface, covers: ReadonlyArray<string>) {
  return fixture({
    id: `work.${surface.name}.disconnected-first-read`,
    title: `${surface.title} loses the host before any rows arrive`,
    covers,
    as: "owner",
    open: surface.open,
    beforeApply: {
      marker: { status: `Loading ${surface.title.toLowerCase()}` },
      rules: [rule(surface.method, { kind: "hang" }, surface.match)],
    },
    setup: (sim) => sim.offline(60_000),
    marker: { text: "You're offline" },
  });
}
