import { fixture, failureAction, rule, type ReadSurface } from "./read-states.ts";

export function liveRefreshFailure(
  surface: ReadSurface,
  list: string,
  record: string,
  title: string,
  covers: ReadonlyArray<string>,
) {
  return fixture({
    id: `work.${surface.name}.refresh-failed`,
    title: `${surface.title} keeps its old answer when a live refresh fails`,
    as: "owner",
    covers,
    open: surface.open,
    beforeApply: { marker: { text: title }, retain: true },
    setup: async (sim) => {
      await sim.setRules([
        rule(surface.method, failureAction(surface.method, "busy"), surface.match),
      ]);
      const streams = await sim.inject("kin.work.subscribe", {
        _tag: "changed",
        seq: 10_000,
        key: record,
        list,
      });
      if (streams === 0) throw new Error("The browser's Work stream was not subscribed");
    },
    marker: { text: "Avalon Flow isn't answering.", startsWith: true, retry: true },
  });
}
