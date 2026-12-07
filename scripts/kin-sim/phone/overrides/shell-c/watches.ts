import type { PhoneOverride } from "../chat-shell.ts";
import { at, failures, hold, org, returnValue, tap, wait } from "./recipe.ts";
import { task, watches, watching } from "./screens.ts";

const route = org + "/watches";
const log = "kin.watches.log";
const time = "2026-12-06T09:00:00.000Z";
const followUp = "Check the folded paper proof";
const look = (index: number) => ({
  _tag: "look",
  look: {
    lookId: `sim-proof-look-${index}`,
    at: time,
    why: "routine",
    did: "checked_work",
    outcome: "changed",
    line: "The printer found a new paper sample.",
    watchId: `sim-proof-watch-${index}`,
    kind: "asked",
    about: `Ambermill proof ${index}`,
    recordKey: null,
  },
});

export const watchRecipes: Readonly<Record<string, PhoneOverride>> = {
  ...Object.fromEntries(
    (["offline", "busy", "device-refused", "gone"] as const).flatMap((name) => {
      const [rules, witness] = failures[name];
      return [
        ["watches.log-failed-" + name, at(route, witness, { rules: [rules(log)] })],
        [
          "watches.list-failed-" + name,
          {
            unavailable:
              "What Avalon Flow checked now reads kin.watches.log, not kin.watches.list. The latter has no list error UI here.",
          },
        ],
        [
          "watches.detail-failed-" + name,
          at(task, witness, {
            rules: [watches, rules("kin.watches.look")],
            steps: [wait(watching), tap(watching), tap("Look now")],
          }),
        ],
      ];
    }),
  ),
  "watches.loading": at(
    route,
    "What Avalon Flow checked",
    { rules: [hold(log)] },
    { type: "Other" },
  ),
  "watches.detail-loading": at(
    route,
    "1 Jan",
    {
      rules: [
        {
          ...hold(log),
          match: { method: log, payloadContains: { day: "2024-01-01" } },
        },
        {
          ...returnValue(log, {
            day: "2026-12-06",
            rows: [look(1)],
            earlier: "2024-01-01",
            watching: 1,
            nextLookAt: null,
          }),
          id: "shell-c:watch-log-today",
        },
      ],
      steps: [wait("Earlier"), tap("Earlier")],
    },
    { type: "Other" },
  ),
  "watches.many": at(route, "Ambermill proof 1", {
    rules: [
      returnValue(log, {
        day: "2026-12-06",
        rows: Array.from({ length: 9 }, (_, index) => look(index + 1)),
        earlier: null,
        watching: 9,
        nextLookAt: null,
      }),
    ],
  }),
  "watches.stop": at(route, "Stop: Check the folded paper proof", {
    rules: [
      returnValue("kin.watches.followUps", {
        followUps: [
          {
            itemId: "sim-proof-follow-up",
            title: followUp,
            dueAt: time,
            onDue: "remind",
            agent: null,
          },
        ],
      }),
    ],
  }),
};
