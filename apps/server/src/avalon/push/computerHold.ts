import type { AvalonMessageId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonPushTopic } from "@t3tools/contracts/avalonPush";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";

import { AvalonPushPresence } from "./AvalonPushPresence.ts";
import type { Push, Recipient } from "./AvalonPushSender.ts";

/** How long someone active on a computer has to read an alert there before their phones ring. */
export const AVALON_COMPUTER_HOLD = Duration.minutes(2);

/** One alert waiting: what to write its push from again, as its rows are by then. */
export type HeldAlert = Pick<Push, "topic" | "chatId" | "source"> & {
  readonly widgetId: Push["data"]["widgetId"];
  readonly told: Recipient;
  readonly at: number;
};

type Holds = {
  /** Whether they have still not read it, noting it when they have. */
  readonly unread: (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    alert: HeldAlert,
  ) => Effect.Effect<boolean>;
  /** Rings their phones once for all of these, oldest first. */
  readonly ring: (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    alerts: ReadonlyArray<HeldAlert>,
  ) => Effect.Effect<void>;
};

const isBell = (topic: AvalonPushTopic) => topic.startsWith("b:");

/**
 * Alerts held from the phones of people active on a computer: one timer per person and topic, so
 * several messages in a chat ring once. In memory only: a held alert has reserved nothing in
 * `avalon_push_sent`, so the sender's recovery pass sends what a restart cut short.
 */
export const makeComputerHolds = Effect.fn("AvalonPush.computerHolds")(function* (holds: Holds) {
  const timers = yield* FiberSet.make<void, never>();
  const presence = yield* AvalonPushPresence;
  const held = new Map<string, Array<HeldAlert>>();
  const holdMs = Duration.toMillis(AVALON_COMPUTER_HOLD);
  // Each ring of the bell has a topic of its own; together they are one thing to a person.
  const keyOf = (orgId: AvalonOrgId, personId: AvalonPersonId, topic: AvalonPushTopic) =>
    JSON.stringify([orgId, personId, isBell(topic) ? "b" : topic]);

  const wait = Effect.fn("AvalonPush.waitAtComputer")(function* (
    key: string,
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    alerts: Array<HeldAlert>,
  ) {
    while (true) {
      const now = yield* Clock.currentTimeMillis;
      yield* Effect.sleep(Math.max(0, alerts[0]!.at + holdMs - now));
      const read = new Set<HeldAlert>();
      for (const alert of alerts)
        if (!(yield* holds.unread(orgId, personId, alert))) read.add(alert);
      const due = (yield* Clock.currentTimeMillis) - holdMs;
      // A ring that didn't wait spoke for these meanwhile.
      if (held.get(key) !== alerts) return;
      const left = alerts.filter((alert) => !read.has(alert));
      // The first was read and another came since: that one has two minutes of its own.
      if (left[0] !== undefined && left[0].at > due) {
        alerts.splice(0, alerts.length, ...left);
        continue;
      }
      held.delete(key);
      if (left.length > 0) yield* holds.ring(orgId, personId, left);
      return;
    }
  });

  return {
    /** Waits for every hold to end. */
    drain: FiberSet.awaitEmpty(timers),
    /** Whether this person's phones wait. A ring that doesn't wait speaks for what did. */
    take: Effect.fn("AvalonPush.holdAtComputer")(function* (
      orgId: AvalonOrgId,
      push: Push,
      told: Recipient,
    ) {
      if (told.delivery !== "ring" || push.released === true) return false;
      const { personId } = told;
      const key = keyOf(orgId, personId, push.topic);
      // What rings through quiet hours, or at a time someone set, never waits.
      if (
        told.quietReCheck !== true ||
        told.timed === true ||
        !(yield* presence.atComputer(orgId, personId))
      ) {
        if (!isBell(push.topic)) held.delete(key);
        return false;
      }
      const alert: HeldAlert = {
        topic: push.topic,
        chatId: push.chatId,
        source: push.source,
        widgetId: push.data.widgetId,
        told,
        at: yield* Clock.currentTimeMillis,
      };
      const waiting = held.get(key);
      if (waiting !== undefined) {
        waiting.push(alert);
        return true;
      }
      const alerts = [alert];
      held.set(key, alerts);
      yield* wait(key, orgId, personId, alerts).pipe(FiberSet.run(timers));
      return true;
    }),
    /** Whether this alert waits, by its topic or as the card a waiting message tells of. */
    has: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      topic: AvalonPushTopic,
      source: AvalonMessageId | undefined,
    ) =>
      held.has(keyOf(orgId, personId, topic)) ||
      (source !== undefined &&
        [...held.values()].some((alerts) =>
          alerts.some(({ told }) => told.personId === personId && told.covers?.anchor === source),
        )),
  };
});
