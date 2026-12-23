import { type EnvironmentId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import type { kinGuardedRead } from "./kinClient.ts";
import { createKinRefreshTriggers } from "./kinRefresh.ts";

export const KIN_BANK_SENDER_METHODS = {
  list: "kin.bankSenders.list",
  add: "kin.bankSenders.add",
  remove: "kin.bankSenders.remove",
  approve: "kin.bankSenders.approve",
  decline: "kin.bankSenders.decline",
} as const;

/**
 * The address in pieces that each end after an `@` or a `.`, so a client breaks a long one only
 * there (never inside a domain label, which reads as a different domain) and never cuts it.
 */
export function kinBankSenderAddressSegments(
  address: string,
): ReadonlyArray<{ readonly text: string; readonly start: number; readonly domain: boolean }> {
  const at = address.lastIndexOf("@");
  return [...address.matchAll(/[^@.]*[@.]|[^@.]+$/g)].map(({ 0: text, index: start }) => ({
    text,
    start,
    domain: start > at,
  }));
}

/**
 * A sentence with an address in it, in pieces a client lays out one beside the other: each word with
 * its space, and the address cut as `kinBankSenderAddressSegments` cuts it. Null with no address.
 */
export function kinAddressSentencePieces(text: string): ReadonlyArray<string> | null {
  if (!text.includes("@")) return null;
  return (text.match(/\S+\s*/g) ?? []).flatMap((word) => {
    if (!word.includes("@")) return [word];
    const segments = kinBankSenderAddressSegments(word).map((segment) => segment.text);
    return segments.length === 0 ? [word] : segments;
  });
}

/** The guarded bank alert sender commands and cached list query for one app runtime. */
export function makeKinBankSenders<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const refreshOn = createKinRefreshTriggers(runtime);
  const bankSendersList = createKinRpcCommand(runtime, {
    label: "kin:bank-senders:list",
    tag: KIN_BANK_SENDER_METHODS.list,
  });
  const readList = guardedRead(bankSendersList);
  return {
    bankSendersList,
    bankSenders: createKinQueryAtomFamily(runtime, {
      label: "kin:bank-senders",
      execute: Effect.fn("KinClient.bankSenders")(function* (input: { readonly orgId: KinOrgId }) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly orgId: KinOrgId };
      }) => refreshOn("company")(target),
    }),
    bankSendersAdd: createKinRpcCommand(runtime, {
      label: "kin:bank-senders:add",
      tag: KIN_BANK_SENDER_METHODS.add,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
    bankSendersRemove: createKinRpcCommand(runtime, {
      label: "kin:bank-senders:remove",
      tag: KIN_BANK_SENDER_METHODS.remove,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
    bankSendersApprove: createKinRpcCommand(runtime, {
      label: "kin:bank-senders:approve",
      tag: KIN_BANK_SENDER_METHODS.approve,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
    bankSendersDecline: createKinRpcCommand(runtime, {
      label: "kin:bank-senders:decline",
      tag: KIN_BANK_SENDER_METHODS.decline,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
  };
}
