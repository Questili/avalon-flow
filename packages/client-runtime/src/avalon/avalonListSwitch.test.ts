import { describe, expect, it } from "vite-plus/test";

import { installForPhoneHome, avalonPhoneHome, avalonSwitcherDot } from "./avalonListSwitch.ts";

describe("avalonPhoneHome", () => {
  it.each([
    { avalonOnly: false, shell: "loading", host: "host", savedHost: true, expected: "loading" },
    // A phone with an Avalon host opens Avalon, whatever list it showed last.
    { avalonOnly: false, shell: "coding", host: "host", savedHost: true, expected: "avalon" },
    { avalonOnly: false, shell: "coding", host: "searching", savedHost: true, expected: "avalon" },
    { avalonOnly: false, shell: "coding", host: "searching", savedHost: null, expected: "loading" },
    // A phone that never reached an Avalon host, or whose host turned Avalon off, is T3 as it was.
    { avalonOnly: false, shell: "coding", host: "searching", savedHost: false, expected: "coding" },
    { avalonOnly: false, shell: "coding", host: "none", savedHost: true, expected: "coding" },
    { avalonOnly: false, shell: "coding", host: "none", savedHost: false, expected: "coding" },
    { avalonOnly: false, shell: "chatOnly", host: "none", savedHost: false, expected: "avalon" },
    { avalonOnly: true, shell: "coding", host: "none", savedHost: false, expected: "avalon" },
  ] as const)("$shell, host $host, saved $savedHost, Avalon-only $avalonOnly: $expected", (row) => {
    expect(avalonPhoneHome(row)).toBe(row.expected);
  });
});

describe("installForPhoneHome", () => {
  it.each([
    // Launcher shortcuts and shares start coding threads: off where Avalon is Home.
    { homes: ["loading", "avalon"], log: ["avalon on"] },
    { homes: ["loading", "coding", "coding"], log: ["coding on"] },
    // A host turning Avalon on or off swaps them, each once.
    {
      homes: ["coding", "avalon", "loading", "avalon", "coding"],
      log: ["coding on", "coding off", "avalon on", "avalon off", "coding on"],
    },
    { homes: ["loading"], log: [] },
  ] as const)("Home $homes runs $log", (row) => {
    const log: Array<string> = [];
    let push: (home: (typeof row.homes)[number]) => void = () => {};
    const install = (name: string) => () => {
      log.push(`${name} on`);
      return () => log.push(`${name} off`);
    };
    const stop = installForPhoneHome(
      (onHome) => {
        push = onHome;
        return () => log.push("unsubscribed");
      },
      { avalon: install("avalon"), coding: install("coding") },
    );
    for (const home of row.homes) push(home);
    expect(log).toEqual(row.log);
    stop();
    expect(log.slice(row.log.length)).toEqual(
      row.log.length === 0 ? ["unsubscribed"] : ["unsubscribed", `${row.homes.at(-1)} off`],
    );
  });
});

describe("avalonSwitcherDot", () => {
  it.each([
    { avalon: { waiting: false, unread: false }, expected: null },
    { avalon: { waiting: false, unread: true }, expected: "unread" },
    { avalon: { waiting: true, unread: true }, expected: "waiting" },
  ] as const)("Avalon $avalon shows $expected", (row) => {
    expect(avalonSwitcherDot(row.avalon)).toBe(row.expected);
  });
});
