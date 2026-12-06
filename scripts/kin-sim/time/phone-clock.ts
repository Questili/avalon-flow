import { inspect } from "../kit/phone/inspector.ts";
import { dateSource } from "./date-source.ts";
import { scenarioTime, type ScenarioTime } from "./settings.ts";

const key = "kin-sim.scenario-date";
export const restorePhoneDate = `(() => {
  const key = Symbol.for(${JSON.stringify(key)});
  if (!globalThis[key]) return false;
  globalThis.Date = globalThis[key];
  delete globalThis[key];
  return true;
})()`;

export function phoneDateExpression(time: ScenarioTime) {
  const { epoch, locale, timeZone } = scenarioTime(time);
  if (epoch === undefined) throw new Error("Phone clock needs a scenario instant");
  return `(() => {
    const observed = new Intl.DateTimeFormat().resolvedOptions();
    const expectedZone = ${JSON.stringify(timeZone)};
    const expectedLocale = ${JSON.stringify(locale)};
    if (expectedZone && new Intl.DateTimeFormat("en-US", { timeZone: observed.timeZone })
        .resolvedOptions().timeZone !== expectedZone)
      throw Error("Hermes uses " + observed.timeZone + "; expected " + expectedZone);
    if (expectedLocale && Intl.getCanonicalLocales(observed.locale)[0] !== Intl.getCanonicalLocales(expectedLocale)[0])
      throw Error("Hermes uses " + observed.locale + "; expected " + expectedLocale);
    const key = Symbol.for(${JSON.stringify(key)});
    const NativeDate = globalThis[key] ?? Date;
    globalThis[key] = NativeDate;
    const now = () => ${epoch};
    globalThis.Date = ${dateSource("NativeDate", "now")};
    return { epoch: Date.now(), locale: observed.locale, timeZone: observed.timeZone };
  })()`;
}

type Evaluate = (port: number, expression: string, targetId: string) => Promise<unknown>;

export async function withPhoneClock<A>(
  metroPort: number,
  targetId: string,
  time: ScenarioTime,
  capture: (advanceTo: (at: string) => Promise<unknown>) => Promise<A>,
  evaluate: Evaluate = inspect,
) {
  if (!targetId.trim()) throw new Error("Select the owned Hermes target by id");
  const set = async (at?: string) => {
    const next = at === undefined ? time : { ...time, at };
    const value = await evaluate(metroPort, phoneDateExpression(next), targetId);
    if (
      typeof value !== "object" ||
      value === null ||
      !("epoch" in value) ||
      value.epoch !== scenarioTime(next).epoch
    )
      throw new Error("Hermes did not acknowledge the scenario clock");
    return value;
  };
  try {
    await set();
    return await capture(set);
  } finally {
    await evaluate(metroPort, restorePhoneDate, targetId);
  }
}
