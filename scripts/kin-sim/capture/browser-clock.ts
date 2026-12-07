import type { Page } from "playwright-core";
import { dateSource } from "../time/date-source.ts";
import { scenarioTime, type ScenarioTime } from "../time/settings.ts";

export const fixBrowserDate = (epoch: number, origin?: number) => `(() => {
  const NativeDate = Date;
  const now = () => ${JSON.stringify(epoch)}${
    origin === undefined ? "" : ` + (NativeDate.now() - ${JSON.stringify(origin)})`
  };
  globalThis.Date = ${dateSource("NativeDate", "now")};
})()`;

export function browserTime(scenario: ScenarioTime, defaultZone: string) {
  const { epoch, locale, timeZone } = scenarioTime(scenario);
  return { epoch, context: { locale: locale ?? "en-US", timezoneId: timeZone ?? defaultZone } };
}

export async function browserClock(
  page: Page,
  epoch: number | undefined,
  fastForward: boolean,
  sync: (epoch: number) => Promise<void>,
) {
  if (fastForward || epoch !== undefined)
    await page.clock.install(epoch === undefined ? undefined : { time: epoch });
  let current = epoch;
  return async (ms: number) => {
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > 2_147_483_647)
      throw new Error("Invalid Playwright clock advance (expected 0–2147483647 milliseconds)");
    if (current !== undefined) {
      current += ms;
      await sync(current);
    }
    await page.clock.fastForward(ms);
    if (current !== undefined) await page.clock.setSystemTime(current);
  };
}
