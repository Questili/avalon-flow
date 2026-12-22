import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { AuthAvalonChatScope } from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { avalonRpcAccess } from "./avalonRpcs.ts";
import {
  AvalonScheduledDetail,
  AvalonScheduledPause,
  AvalonScheduledRpcs,
} from "./avalonScheduled.ts";

const isPause = Schema.is(AvalonScheduledPause);
const isDetail = Schema.is(AvalonScheduledDetail);
const encodeDetail = Schema.encodeSync(AvalonScheduledDetail);
const decodeDetail = Schema.decodeUnknownSync(AvalonScheduledDetail);

it("declares person RPCs behind the chat scope; ownership is decided per item by the service", () => {
  for (const { _tag: method } of AvalonScheduledRpcs) {
    expect(avalonRpcAccess(method), method).toBe("person");
    expect(clientRpcRequiredScopes(method, undefined), method).toEqual([AuthAvalonChatScope]);
  }
  expect(isPause({ orgId: "org", id: "native:one", note: "n".repeat(241) })).toBe(false);
});

it("round-trips the list row and detail without exposing a separate reminder or automation type", () => {
  const at = "2026-12-05T09:00:00.000Z";
  const detail = {
    item: {
      id: "deferral:one:due",
      title: "Call the shop",
      owner: { personId: "person", name: "Jules" },
      agentRuns: false,
      completed: false,
      agent: null,
      destination: null,
      createdAt: at,
      timeZone: "Asia/Kolkata",
      schedule: { type: "once", runAt: at },
      nextAt: at,
      waitsUntil: null,
      pause: null,
      lastRun: null,
      can: { pause: true, resume: false, delete: true, runNow: true, edit: false },
    },
    words: "Call the shop",
    runs: [
      { at, outcome: "could_not_run", reason: "No chat to remind in." },
      { at, outcome: "nothing_new" },
      { at, outcome: "handed_off" },
      { at, outcome: "posted" },
    ],
  };
  expect(encodeDetail(decodeDetail(detail))).toEqual(detail);
  expect(isDetail({ ...detail, runs: Array(6).fill(detail.runs[0]) })).toBe(false);
});
