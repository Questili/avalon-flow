import { Outlet, redirect } from "@tanstack/react-router";

import { AppSidebarLayout } from "../components/AppSidebarLayout";
import { CommandPalette } from "../avalon/AvalonCommandPalette";
import type { resolveInitialServerAuthGateState } from "../environments/primary";
import { avalonListAt } from "./avalonListSwitch";
import { isAvalonTeammateGate } from "./avalonTeammateGate";
import { rememberAvalonTeammate } from "./avalonTeammateMark";

export { isAvalonTeammateGate };

type AuthGateState = Awaited<ReturnType<typeof resolveInitialServerAuthGateState>>;

/** Marks a teammate's browser and lands its session on Avalon's list, any settings page over it. */
export function routeAvalonSession(authGateState: AuthGateState, pathname: string) {
  if (authGateState.status === "authenticated")
    rememberAvalonTeammate(isAvalonTeammateGate(authGateState));
  if (isAvalonTeammateGate(authGateState) && avalonListAt(pathname) !== "avalon") {
    throw redirect({
      to: "/avalon",
      search: pathname.startsWith("/settings")
        ? { settings: pathname.split("/")[2] || "general" }
        : {},
      replace: true,
    });
  }
}

/** A teammate's session gets Avalon's list and chats: no setup, thread sync or coding chrome. */
export function AvalonChatOnlyRoot() {
  return (
    <CommandPalette>
      <AppSidebarLayout chatOnly>
        <Outlet />
      </AppSidebarLayout>
    </CommandPalette>
  );
}
