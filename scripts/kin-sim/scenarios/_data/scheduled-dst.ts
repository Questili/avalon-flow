// @effect-diagnostics globalDate:off -- proves Chromium’s overridden native Date.
import { KinScheduledDetail, KinScheduledList } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { VerifyError } from "../../../kin-verify/rpc.ts";
import type { SimHandle, SimScenario } from "../../types.ts";

const at = "2031-03-09T09:55:00.000Z";
const timeZone = "America/Los_Angeles";
const title = "DST proof: check the violet printing plates";
const nextAt = "2031-03-09T10:30:00.000Z";
const clockText = "Pacific Daylight Time";
const slotText = "3:30";
const decodeList = Schema.decodeUnknownSync(KinScheduledList);
const decodeDetail = Schema.decodeUnknownSync(KinScheduledDetail);

async function readSchedule(sim: SimHandle) {
  const list = decodeList(await sim.rpc("owner", "kin.scheduled.list", { scope: "mine" }));
  const row = list.items.find((item) => item.title === title);
  if (row?.nextAt !== nextAt || row.timeZone !== timeZone)
    throw new Error(`Expected ${nextAt} in ${timeZone}, got ${JSON.stringify(row ?? null)}`);
  const detail = decodeDetail(await sim.rpc("owner", "kin.scheduled.get", { id: row.id }));
  if (detail.item.nextAt !== nextAt || detail.runs.length !== 0)
    throw new Error("Scheduled list and detail disagree, or the run fired before its slot");
  return row.id;
}

export default {
  id: "data.scheduled-dst",
  title: "A 3:30 AM wall-clock repeat keeps its slot through the spring DST gap",
  as: "owner",
  covers: [],
  at,
  timeZone,
  locale: "en-US",
  open: { web: "scheduled?item=$schedule" },
  setup: async (sim) => {
    await sim.rpc("owner", "kin.triggers.setTimeZone", { timeZone });
    const outcomes = await sim
      .agentSay({
        agent: "chief",
        timeoutMs: 45_000,
        person: "owner",
        say: `Please schedule "${title}" at 03:30 every day. Post the plate-readiness reminder here.`,
        reply: "I set the daily printing-plates reminder.",
        calls: [
          {
            name: "kin_schedule",
            arguments: {
              what: "Check the violet printing plates and post their readiness here.",
              title,
              chatId: "$chat",
              at: "03:30",
              days: [0, 1, 2, 3, 4, 5, 6],
            },
          },
        ],
      })
      .catch((error: unknown) => {
        // The schedule tool may commit without a separate chat reply, which agentSay waits for.
        if (!(error instanceof VerifyError) || !error.message.includes("did not finish the turn"))
          throw error;
        return undefined;
      });
    if (outcomes?.some(({ error }) => error))
      throw new Error(`Scripted schedule tool did not finish: ${JSON.stringify(outcomes)}`);
    return { routeValues: { schedule: await readSchedule(sim) } };
  },
  settle: "idle",
  webProof: {
    before: [
      { do: "check", anchor: { target: `text:${title}`, within: "role:dialog" } },
      { do: "check", anchor: { target: `contains:${clockText}`, within: "role:dialog" } },
    ],
    steps: [{ do: "wait", target: "browser:fast-forward", ms: 360_000 }, { do: "reload" }],
    afterSteps: async (sim) => {
      await readSchedule(sim);
    },
    witness: [
      { target: `text:${title}`, within: "role:dialog" },
      { target: `contains:${clockText}`, within: "role:dialog" },
      { target: `contains:${slotText}`, within: "role:dialog" },
    ],
    check: async (page) => {
      const local = await page.evaluate(() => ({
        hour: new Date().getHours(),
        minute: new Date().getMinutes(),
        locale: navigator.language,
      }));
      if (local.hour !== 3 || local.minute !== 1 || local.locale !== "en-US")
        throw new Error(`Browser did not pass through the DST gap: ${JSON.stringify(local)}`);
    },
    exactPath: true,
  },
} satisfies SimScenario;
