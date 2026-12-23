import {
  canonicalTimeZone,
  AvalonChatError,
  avalonWhenFormat,
  type EnvironmentId,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import type { Atom, AtomRegistry } from "effect/reactivity";

import { runAvalonCommand } from "./avalonRunCommand.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import type { AtomCommandResult } from "../state/runtime.ts";
import { createAvalonRpcCommand } from "./avalonAccess.ts";
import { avalonSureDeviceRegion } from "./avalonCompanyProfile.ts";
import { avalonNowMs } from "./avalonNow.ts";

export const AVALON_TIME_ZONE_PLACEHOLDER = "City or region";
export const AVALON_TIME_ZONE_NO_MATCH = "No time zone matches that.";

const WALL_CLOCK = /^(\d{2}):(\d{2})$/;

/** A set time such as "22:00" on the reader's clock, as chats write times: "10:00 PM" or "22:00". */
export function avalonClockText(hhmm: string, locale?: string): string {
  const match = WALL_CLOCK.exec(hhmm);
  if (match === null) return hhmm;
  // Read in UTC, so no zone's daylight-saving gap moves the hour.
  return avalonWhenFormat("time", { zone: "UTC", locale }).format(
    Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])),
  );
}

/** "10:00 PM – 7:00 AM": a span of set times on the reader's clock. */
export const avalonClockSpan = (from: string, to: string, locale?: string) =>
  `${avalonClockText(from, locale)} – ${avalonClockText(to, locale)}`;

/** Whether two zone names are one zone: `Asia/Calcutta` is `Asia/Kolkata`. */
export const avalonSameTimeZone = (a: string, b: string) => {
  try {
    return canonicalTimeZone(a) === canonicalTimeZone(b);
  } catch {
    return a === b;
  }
};

// ICU still answers with a zone's old spelling; people know it by the current one.
const CURRENT_NAMES: Readonly<Record<string, string>> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Godthab": "America/Nuuk",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** A zone as profiles name it: "Asia/Kolkata", never the old "Asia/Calcutta". */
export const avalonZoneName = (zone: string) => CURRENT_NAMES[zone] ?? zone;

const OLD_NAMES: Readonly<Record<string, string>> = {
  UTC: "GMT",
  ...Object.fromEntries(Object.entries(CURRENT_NAMES).map(([old, current]) => [current, old])),
};

/** What finds a zone when typed, lowercased with "_" and "/" as spaces: "calcutta" finds Kolkata. */
export const avalonZoneSearchText = (zone: string) =>
  `${zone} ${OLD_NAMES[zone] ?? ""}`.toLowerCase().replace(/[_/]+/g, " ");

const OFFSET_ONLY = /^(GMT|UTC)([+\-\u2212]|$)/;
// POSIX signs: `Etc/GMT-13` is thirteen hours ahead of UTC.
const FIXED_OFFSET = /^Etc\/GMT([+-])(\d{1,2})$/;

/**
 * A zone as a person names it, in the platform's words for this device's language: "India
 * Standard Time", "Pacific Time". Never the id; "Kolkata" where the platform has no name for it.
 */
const UNIVERSAL = /^(?:Etc\/)?(?:UTC|UCT|GMT|GMT0|Universal|Zulu|Greenwich)$/;

export function avalonZoneLabel(zone: string, locale?: string, at = avalonNowMs()): string {
  // People say "UTC"; the platform's long name ("Coordinated Universal Time") reads as jargon.
  if (UNIVERSAL.test(zone)) return "UTC";
  for (const style of ["longGeneric", "long"] as const) {
    try {
      const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: style })
        .formatToParts(at)
        .find((part) => part.type === "timeZoneName")?.value;
      if (name !== undefined && name !== "" && !OFFSET_ONLY.test(name)) return name;
    } catch {
      // An engine without this style, or a zone it doesn't know: try the next.
    }
  }
  const fixed = FIXED_OFFSET.exec(zone);
  if (fixed !== null) return `GMT${fixed[1] === "-" ? "+" : "-"}${Number(fixed[2])}`;
  return (avalonZoneName(zone).split("/").at(-1) ?? zone).replaceAll("_", " ");
}

// The host's answer ends the sync for this run; a dropped link, a session not loaded yet or a
// host still starting up is tried again at the next directory read.
const isAvalonChatError = Schema.is(AvalonChatError);
const answered = (result: AtomCommandResult<unknown, unknown>) => {
  if (result._tag === "Success") return true;
  const error = Cause.squash(result.cause);
  return isAvalonChatError(error) && error.reason !== "unavailable";
};

/**
 * The owner's own device keeps the company's zone: once per app run and org, when none was set
 * (the host's stands in) or it differs, this device's zone is stored. A co-owner's never is.
 * A new company takes this device's country too, where nothing about it is in doubt.
 */
export function createAvalonOwnerTimeZoneSync<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const accessRead = createAvalonRpcCommand(runtime, {
    label: "avalon:time-zone:access",
    tag: "avalon.access.me",
  });
  const read = createAvalonRpcCommand(runtime, {
    label: "avalon:time-zone:read",
    tag: "avalon.triggers.getTimeZone",
  });
  const set = createAvalonRpcCommand(runtime, {
    label: "avalon:time-zone:set",
    tag: "avalon.triggers.setTimeZone",
  });
  const setProfile = createAvalonRpcCommand(runtime, {
    label: "avalon:country:set",
    tag: "avalon.work.setCompanyProfile",
  });
  // Running or settled. The calls authorize themselves, waiting for the session to load.
  const started = new Set<string>();
  return (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    orgIds: ReadonlyArray<AvalonOrgId>,
  ) => {
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!device) return Promise.resolve();
    const sync = async (orgId: AvalonOrgId) => {
      const key = `${environmentId}\u0000${orgId}`;
      if (started.has(key)) return;
      started.add(key);
      const settled = (result: AtomCommandResult<unknown, unknown>) => {
        if (!answered(result)) started.delete(key);
      };
      const target = { environmentId, input: { orgId } };
      const me = await runAvalonCommand(registry, accessRead, target);
      if (me._tag !== "Success") return settled(me);
      if (me.value.access !== "owner") return;
      const country = me.value.countryNeeded === true ? avalonSureDeviceRegion() : null;
      if (country !== null)
        await runAvalonCommand(registry, setProfile, {
          environmentId,
          input: { orgId, rev: 0, country },
        });
      const stored = await runAvalonCommand(registry, read, target);
      if (stored._tag !== "Success") return settled(stored);
      if (stored.value.fromHost !== true && avalonSameTimeZone(stored.value.timeZone, device))
        return;
      settled(
        await runAvalonCommand(registry, set, {
          environmentId,
          input: { orgId, timeZone: device },
        }),
      );
    };
    return Promise.all(orgIds.map(sync)).then(() => undefined);
  };
}
