import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonOpenRead } from "@t3tools/contracts/avalonOpen";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { avalonOpenState } from "./avalonOpenBadgeHooks.ts";

import {
  avalonFreshNews,
  createAvalonBellReadTracker,
  finishAvalonBellReadAttempt,
  nextAvalonBellReadAttempt,
  rereadAvalonHome,
} from "./useAvalonBell.ts";

it("news stays new for the whole visit, and no longer on the next one", () => {
  const came = avalonFreshNews(new Set(), true, [1]);
  // Marked read on the host while they look.
  const read = avalonFreshNews(came, true, []);
  expect([...read]).toEqual([1]);

  // They leave before the host has marked 2 as read, which it then does while 3 comes.
  const more = avalonFreshNews(read, true, [2]);
  expect([...more]).toEqual([1, 2]);
  const left = avalonFreshNews(more, false, [2]);
  const away = avalonFreshNews(left, false, [3]);
  expect(away).toBe(left);
  expect([...avalonFreshNews(away, true, [3])]).toEqual([3]);
});

it("a pull on Home reads the Space waits and the bell again, each only where it can be read", async () => {
  const registry = AtomRegistry.make();
  const reads = { open: 0, bell: 0 };
  const answer = (name: keyof typeof reads) =>
    Atom.make(() => {
      reads[name] += 1;
      return AsyncResult.success(reads[name]);
    });
  const [open, page] = [answer("open"), answer("bell")];
  const streamed = Atom.make<boolean | null>(true);
  const allowed = Atom.make(true);
  type Reread = Parameters<typeof rereadAvalonHome>;
  const pull = () =>
    rereadAvalonHome(
      registry,
      { openLive: () => open, openStreamed: () => streamed } as unknown as Reread[1],
      { listRead: { permissionAtom: () => allowed }, page: () => page } as unknown as Reread[2],
      { environmentId: EnvironmentId.make("env"), orgId: AvalonOrgId.make("org") },
    );
  for (const atom of [open, page]) registry.mount(atom);
  await pull();
  expect(reads).toEqual({ open: 2, bell: 2 });
  registry.set(streamed, false);
  registry.set(allowed, false);
  await pull();
  expect(reads).toEqual({ open: 2, bell: 2 });
});

it("retries failed mark-read on reconnect/focus epoch and isolates acknowledgements per target", () => {
  const tracker = createAvalonBellReadTracker();
  const targetA = "env-a\u0000org-shared";
  const targetB = "env-b\u0000org-shared";

  const first = nextAvalonBellReadAttempt(tracker, { targetKey: targetB, upTo: 7, retryEpoch: 0 });
  expect(first).not.toBeNull();
  // Does not duplicate while in flight.
  expect(
    nextAvalonBellReadAttempt(tracker, { targetKey: targetB, upTo: 7, retryEpoch: 0 }),
  ).toBeNull();

  // Failure does not advance ackedUpTo and does not spin in the same epoch.
  finishAvalonBellReadAttempt(tracker, {
    targetKey: targetB,
    upTo: 7,
    attemptKey: first!,
    succeeded: false,
    active: true,
  });
  expect(tracker.ackedUpTo).toBe(0);
  expect(
    nextAvalonBellReadAttempt(tracker, { targetKey: targetB, upTo: 7, retryEpoch: 0 }),
  ).toBeNull();

  // Reconnect or refocus bumps retryEpoch and retries cleanly.
  const retry = nextAvalonBellReadAttempt(tracker, { targetKey: targetB, upTo: 7, retryEpoch: 1 });
  expect(retry).not.toBeNull();
  finishAvalonBellReadAttempt(tracker, {
    targetKey: targetB,
    upTo: 7,
    attemptKey: retry!,
    succeeded: true,
    active: true,
  });
  expect(tracker.ackedUpTo).toBe(7);
  // Once acknowledged, same seq is not sent again even on a new epoch.
  expect(
    nextAvalonBellReadAttempt(tracker, { targetKey: targetB, upTo: 7, retryEpoch: 2 }),
  ).toBeNull();

  // Switching to another host with the same seq resets the tracker and ignores late completions.
  const onA = nextAvalonBellReadAttempt(tracker, { targetKey: targetA, upTo: 7, retryEpoch: 3 });
  expect(onA).not.toBeNull();
  finishAvalonBellReadAttempt(tracker, {
    targetKey: targetB,
    upTo: 99,
    attemptKey: retry!,
    succeeded: true,
    active: true,
  });
  expect(tracker.ackedUpTo).toBe(0);
});

it("marks Home's waiting list loading or failed only while supported and still without a value", () => {
  const held = { counts: { waiting: 0 }, rows: [] } as unknown as AvalonOpenRead;
  expect(avalonOpenState(false, AsyncResult.initial())).toEqual({
    value: undefined,
    result: undefined,
    pending: null,
    failed: false,
  });
  expect(avalonOpenState(true, AsyncResult.initial()).pending).toBe("loading");
  expect(
    avalonOpenState(true, AsyncResult.failure(Cause.fail(new Error("retry")), { waiting: true })),
  ).toMatchObject({ pending: "loading", failed: true });
  expect(
    avalonOpenState(true, AsyncResult.failure(Cause.fail(new Error("down")), { waiting: false })),
  ).toMatchObject({ pending: "failed", failed: true });
  expect(
    avalonOpenState(
      true,
      AsyncResult.failure(Cause.fail(new Error("down")), {
        waiting: false,
        previousSuccess: Option.some(AsyncResult.success(held)),
      }),
    ),
  ).toMatchObject({ value: held, pending: null, failed: false });
  expect(avalonOpenState(true, AsyncResult.success(held))).toMatchObject({
    value: held,
    pending: null,
  });
});
