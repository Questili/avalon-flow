import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPushError,
  AvalonPushPlatform,
  AvalonPushSendingStatus,
  AvalonPushTopic,
  AvalonPushReconcileResult,
} from "@t3tools/contracts/avalonPush";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";

import type { PushDecision } from "../agentReasons/pushDecisions.ts";
import type { AvalonPushNotification, AvalonPushOutcome } from "./AvalonPushSender.ts";
import type { AvalonPushSettled } from "./AvalonPushTopics.ts";

/**
 * Avalon's push sender (`AvalonPushSender.ts` builds it). Its tag stands alone so the pulse and other
 * services that settle what pushes told can reach it without importing how it sends.
 */
export class AvalonPushSender extends Context.Service<
  AvalonPushSender,
  {
    readonly status: AvalonPushSendingStatus;
    /** Whether pushes to this platform's devices go anywhere. */
    readonly statusFor: (platform: AvalonPushPlatform) => AvalonPushSendingStatus;
    /** Call after the commit; it sends in the background, outliving the request, and never fails. */
    readonly notify: (
      notification: AvalonPushNotification,
    ) => Effect.Effect<Fiber.Fiber<AvalonPushOutcome>>;
    /**
     * Call after a commit that may have settled what pushes told people of: each one that no longer
     * needs its person is withdrawn from their phones, batched per person. Never fails.
     */
    readonly settle: (orgId: AvalonOrgId, settled: AvalonPushSettled) => Effect.Effect<void>;
    /** Waits for every batch of withdrawals already started to be sent. */
    readonly noteDecision: (decision: PushDecision) => Effect.Effect<void>;
    readonly drainDecisions: Effect.Effect<void>;
    readonly lostDecisions: Effect.Effect<number>;
    readonly drainWithdrawals: Effect.Effect<void>;
    /** Waits for every alert held for someone at a computer to be rung or dropped. */
    readonly drainHolds: Effect.Effect<void>;
    /**
     * One bounded pass over what pushes told that is still live: whatever no longer stands, by the
     * check reconcile uses, is withdrawn. Heals a batch a restart lost or a gateway refused.
     */
    readonly recover: Effect.Effect<void>;
    /** Of the topics a phone of `personId` still shows, the settled ones, and their badge. */
    readonly reconcile: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      topics: ReadonlyArray<AvalonPushTopic>,
    ) => Effect.Effect<AvalonPushReconcileResult, AvalonPushError>;
  }
>()("t3/avalon/push/AvalonPushSenderService/AvalonPushSender") {}
