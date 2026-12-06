import { chatReasonMessages, messageExamples } from "./messages.ts";
import { contractMethods } from "./contracts.ts";
import type { SimRule } from "../types.ts";

export type FaultRule = SimRule;

export function faultMatrix() {
  return Object.fromEntries(
    contractMethods().map(({ method, stream, errors }) => {
      const fault = (id: string, action: SimRule["action"]): SimRule => ({
        id: `fault.${method}.${id}`,
        match: { method },
        action,
      });
      const drop: SimRule = {
        id: `fault.${method}.drop`,
        match: { method },
        action: { kind: "drop", afterItems: 1 },
      };
      return [
        method,
        [
          ...errors.flatMap(({ tag, example }) => {
            if (tag !== "KinChatError") return [fault(tag, { kind: "fail", error: example })];
            return [...chatReasonMessages()].map(([reason, reference]) => {
              const genuine = messageExamples(method).find(
                (entry) => entry.tag === tag && entry.reason === reason,
              );
              return fault(
                reason === "unavailable"
                  ? tag
                  : `${tag}.${reason}${genuine === undefined ? ".contract-only" : ""}`,
                {
                  kind: "fail",
                  error: { _tag: tag, reason, message: (genuine ?? reference).message },
                },
              );
            });
          }),
          ...(errors.some(({ tag }) => tag === "KinChatError")
            ? [
                fault("KinChatError.mayHaveGone.contract-only", {
                  kind: "fail",
                  error: {
                    _tag: "KinChatError",
                    reason: "conflict",
                    message: chatReasonMessages().get("conflict")!.message,
                    mayHaveGone: { tryId: "sim-mail-try", at: "2026-12-06T12:00:00.000Z" },
                  },
                }),
                fault("KinChatError.farAbove.contract-only", {
                  kind: "fail",
                  error: {
                    _tag: "KinChatError",
                    reason: "invalid_state",
                    message: chatReasonMessages().get("invalid_state")!.message,
                    farAbove: { list: "Expenses", largest: { minor: 10_000, currency: "INR" } },
                  },
                }),
                fault("KinChatError.privateNow.contract-only", {
                  kind: "fail",
                  error: {
                    _tag: "KinChatError",
                    reason: "not_found",
                    message: chatReasonMessages().get("not_found")!.message,
                    privateNow: { by: "Fixture owner" },
                  },
                }),
              ]
            : []),
          fault("delay", { kind: "delay", ms: 3_000 }),
          fault("hang", { kind: "hang" }),
          fault("defect", { kind: "defect", message: `Simulated defect in ${method}.` }),
          ...(stream
            ? [
                fault("pace", { kind: "pace", itemMs: 1_000 }),
                fault("cut", { kind: "cut", afterItems: 1 }),
                drop,
              ]
            : []),
        ],
      ] as const;
    }),
  );
}
