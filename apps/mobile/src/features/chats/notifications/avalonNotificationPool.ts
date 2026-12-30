import {
  avalonBadgeCount,
  avalonChatSettled,
  avalonInboxSettledSince,
  type AvalonInboxState,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_PUSH_TOPICS_MAX,
  type AvalonPushTopic,
  type AvalonPushReconcileInput,
  type AvalonPushReconcileResult,
} from "@t3tools/contracts/avalonPush";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { coalescedRun } from "../../../lib/coalescedRun";
import type { createAvalonBadges } from "./avalonBadge";
import {
  avalonDeliveredTopics,
  avalonReconcileRemovals,
  avalonSettledNotificationIds,
} from "./avalonPushPayload";

/** One foreground connection. Reconnecting starts a new pool and invalidates outstanding reads. */
export function createAvalonNotificationPool(options: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly list: () => Promise<ReadonlyArray<unknown>>;
  readonly dismiss: (identifier: string) => Promise<void>;
  readonly ask: (input: AvalonPushReconcileInput) => Promise<AvalonPushReconcileResult | null>;
  readonly badges: ReturnType<typeof createAvalonBadges> | null;
}) {
  const { environmentId, orgId: activeOrg, badges, list, dismiss, ask } = options;
  let stopped = false;
  let started = false;
  let fresh = true;
  let failures = 0;
  let cancelRetry: (() => void) | undefined;
  let inbox: AvalonInboxState | null = null;
  let bell = 0;
  let lastCount: number | null = null;
  const arrivals: Array<unknown> = [];

  const reconcile = async (incoming: ReadonlyArray<unknown>) => {
    const listed = await list();
    const byOrg = new Map<AvalonOrgId, Set<AvalonPushTopic>>();
    for (const { orgId, topic } of avalonDeliveredTopics([...listed, ...incoming], environmentId))
      byOrg.set(orgId, (byOrg.get(orgId) ?? new Set()).add(topic));
    // A reconnect also repairs the count when the tray is empty.
    if (badges && fresh && !byOrg.has(activeOrg)) byOrg.set(activeOrg, new Set());
    let complete = true;
    for (const [orgId, group] of byOrg) {
      const topics = [...group];
      const scope = { environmentId, orgId };
      for (let offset = 0; offset < Math.max(1, topics.length); offset += AVALON_PUSH_TOPICS_MAX) {
        if (stopped) return false;
        const before = inbox;
        const unread = bell;
        const current = () => !stopped && before === inbox && unread === bell;
        const reset = badges && fresh && orgId === activeOrg;
        const checkpoint = reset ? await badges.checkpoint(scope) : undefined;
        if (stopped) return false;
        const result = await ask({
          orgId,
          topics: topics.slice(offset, offset + AVALON_PUSH_TOPICS_MAX),
        });
        if (result === null) {
          complete = false;
          continue;
        }
        // The same native identifier may now belong to a newer version.
        if (stopped) return false;
        const presented = await list();
        if (stopped) return false;
        await Promise.all(
          avalonReconcileRemovals(presented, scope, result, Date.now()).map(dismiss),
        );
        if (badges && orgId === activeOrg && current()) {
          await badges.apply(scope, result, { current, ...(reset ? { checkpoint } : {}) });
          fresh = false;
          lastCount = null;
        }
      }
    }
    return complete;
  };

  const trigger = coalescedRun(async () => {
    cancelRetry?.();
    if (stopped) return;
    const incoming = arrivals.splice(0);
    const complete = await reconcile(incoming).catch((cause: unknown) =>
      console.warn("Reconciling Avalon notifications failed", cause),
    );
    if (stopped) return;
    if (complete) {
      failures = 0;
      return;
    }
    failures++;
    if (failures <= 3) {
      arrivals.push(...incoming);
      cancelRetry = scheduleAvalonBounded(
        { delayMs: 5_000 * failures, maxRuns: 1 },
        () => void trigger(),
      );
    }
  });

  const liveBadge = (force = false) => {
    if (!badges || !inbox) return;
    const count = avalonBadgeCount(inbox) + bell;
    if (force || count !== lastCount) {
      lastCount = count;
      void badges
        .live(count)
        .catch((cause: unknown) => console.warn("Setting the Avalon badge failed", cause));
    }
  };

  return {
    connect() {
      started = true;
      void trigger();
    },
    bellChanged(unread: number) {
      bell = unread;
      liveBadge();
      if (started) void trigger();
    },
    inboxChanged(live: AvalonInboxState) {
      const before = inbox;
      inbox = live;
      liveBadge();
      void list()
        .then(async (presented) => {
          if (stopped || live !== inbox) return;
          const ids = avalonSettledNotificationIds(
            presented,
            environmentId,
            (chatId, orgId) => orgId === activeOrg && avalonChatSettled(live, chatId),
          );
          await Promise.all(ids.map(dismiss));
        })
        .catch((cause: unknown) =>
          console.warn("Clearing read Avalon notifications failed", cause),
        );
      if (
        started &&
        (failures > 0 ||
          before === null ||
          avalonInboxSettledSince(before, live) ||
          (badges && fresh))
      )
        void trigger();
    },
    arrived(notification: unknown) {
      arrivals.push(notification);
      void trigger();
    },
    restoreBadge: () => liveBadge(true),
    stop() {
      stopped = true;
      cancelRetry?.();
    },
  };
}
