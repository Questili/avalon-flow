import * as DateTime from "effect/DateTime";

export interface ScenarioTime {
  readonly at?: string;
  readonly timeZone?: string;
  readonly locale?: string;
}

export function scenarioTime({ at, timeZone, locale }: ScenarioTime) {
  const epoch = at === undefined ? undefined : Date.parse(at);
  if (
    at !== undefined &&
    (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at) ||
      !Number.isFinite(epoch) ||
      DateTime.formatIso(DateTime.makeUnsafe(epoch!)) !== at)
  )
    throw new Error("Scenario at must be a canonical UTC instant (YYYY-MM-DDTHH:mm:ss.sssZ)");
  const format = new Intl.DateTimeFormat(locale ?? "en-US", { timeZone: timeZone ?? "UTC" });
  return {
    epoch,
    locale,
    timeZone: timeZone === undefined ? undefined : format.resolvedOptions().timeZone,
  };
}
