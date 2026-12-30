import { sessionIsChatOnly } from "@t3tools/contracts/auth";

// T3's sign-in imports this file, so it must import nothing from T3's sign-in.
export const isAvalonTeammateSession = sessionIsChatOnly;

/** A teammate's sign-in gate: it reaches Avalon chats and nothing else in the app. */
export const avalonTeammateGate = () => ({ status: "authenticated", chatOnly: true }) as const;

export function isAvalonTeammateGate(gate: unknown): boolean {
  return (
    typeof gate === "object" &&
    gate !== null &&
    "status" in gate &&
    gate.status === "authenticated" &&
    "chatOnly" in gate &&
    gate.chatOnly === true
  );
}
