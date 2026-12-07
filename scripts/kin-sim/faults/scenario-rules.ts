import type { KinChatError } from "@t3tools/contracts";
import type { SimRule } from "../types.ts";
import { deviceScopeError } from "./authorization.ts";
import { messageExamples } from "./messages.ts";

export const serverFailure = (method: string, reason: KinChatError["reason"], message?: string) => {
  const error = messageExamples(method).find(
    (entry) =>
      entry.tag === "KinChatError" &&
      entry.reason === reason &&
      (message === undefined || entry.message === message),
  );
  if (!error) throw new Error(`No evidenced ${reason} for ${method}`);
  return { _tag: "KinChatError", reason, message: error.message } as const;
};

export const serverFailureRule = (
  method: string,
  reason: KinChatError["reason"],
  message?: string,
): SimRule => ({
  id: `fault.${method}.KinChatError.${reason}`,
  match: { method },
  action: { kind: "fail", error: serverFailure(method, reason, message) },
});

export const deviceRefusalRule = (method: string): SimRule => ({
  id: `fault.${method}.EnvironmentAuthorizationError`,
  match: { method },
  action: { kind: "fail", error: deviceScopeError(method) },
});
