import { describe, expect, it, vi } from "vite-plus/test";

import { avalonSameTimeZone, avalonZoneLabel, avalonZoneName } from "./avalonTimeZone.ts";

describe("avalonSameTimeZone", () => {
  it("treats a zone's old and new names as one zone", () => {
    expect(avalonSameTimeZone("Asia/Kolkata", "Asia/Calcutta")).toBe(true);
    expect(avalonSameTimeZone("Europe/Kyiv", "Europe/Kiev")).toBe(true);
    expect(avalonSameTimeZone("Asia/Kolkata", "Asia/Dubai")).toBe(false);
  });

  it("does so on an iPhone, whose engine answers with the spelling it was given", () => {
    const Platform = Intl.DateTimeFormat;
    using _format = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, options) {
      const format = new Platform(locale, options);
      const resolved = format.resolvedOptions();
      format.resolvedOptions = () => ({
        ...resolved,
        timeZone: options?.timeZone ?? resolved.timeZone,
      });
      return format;
    } as typeof Intl.DateTimeFormat);
    expect(avalonSameTimeZone("Asia/Kolkata", "Asia/Calcutta")).toBe(true);
    expect(avalonSameTimeZone("Asia/Kolkata", "Asia/Dubai")).toBe(false);
  });
});

describe("avalonZoneName", () => {
  it("names a zone by its current spelling, as profiles do", () => {
    expect(avalonZoneName("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(avalonZoneName("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(avalonZoneName("America/New_York")).toBe("America/New_York");
  });
});

describe("avalonZoneLabel", () => {
  const january = Date.UTC(2026, 0, 15);
  it.each([
    ["Asia/Kolkata", "India Standard Time"],
    ["Asia/Calcutta", "India Standard Time"],
    ["America/Los_Angeles", "Pacific Time"],
    ["Pacific/Auckland", "New Zealand Time"],
    ["UTC", "UTC"],
    ["Etc/UTC", "UTC"],
    ["Etc/GMT-13", "GMT+13"],
    ["Etc/GMT+5", "GMT-5"],
  ])("names %s as %s, never by its id", (zone, label) => {
    expect(avalonZoneLabel(zone, "en", january)).toBe(label);
  });
  it("names a zone the platform doesn't know by its place", () => {
    expect(avalonZoneLabel("Not/Real_Place", "en", january)).toBe("Real Place");
  });
});
