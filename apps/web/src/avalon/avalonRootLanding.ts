import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { AVALON_INVITE_LINK_PATH } from "@t3tools/shared/avalonJoinLink";
import { redirect, type ParsedLocation } from "@tanstack/react-router";

import { GUEST_PAGE_PATH } from "../guestPage";
import { AVALON_CODING_SETTINGS } from "./avalonNoCode";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A coding thread's address that Avalon turned back, so Avalon can say whose it was. */
    avalonStrayThread?: { readonly environmentId: string; readonly threadId: string };
  }
}

/** Addresses the Avalon web app shows: Avalon's pages, the app's settings over them, and sign-in. */
const AVALON_KEEPS = [
  "/avalon",
  "/settings",
  "/usage",
  "/pair",
  "/connect",
  "/connect-agent",
  "/approve-agent",
  "/welcome",
  GUEST_PAGE_PATH,
  AVALON_INVITE_LINK_PATH,
];

// T3 Code's two-part addresses that aren't a thread's `/<environmentId>/<threadId>`.
const NOT_A_THREAD = new Set(["draft", "projects", "settings", "avalon"]);

const decoded = (part: string | undefined) => {
  if (part === undefined || part === "") return null;
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

/**
 * Where an address lands in the Avalon web app: null when Avalon shows it, else Avalon's home, naming the
 * thread when the address was one (`/<environmentId>/<threadId>` or `/threads/…`).
 */
export function avalonCodingLanding(
  pathname: string,
): { readonly stray: ScopedThreadRef | null; readonly settings?: true } | null {
  if (AVALON_CODING_SETTINGS.has(pathname.replace(/\/$/, "")))
    return { stray: null, settings: true };
  if (AVALON_KEEPS.some((kept) => pathname === kept || pathname.startsWith(`${kept}/`)))
    return null;
  const parts = pathname.replace(/\/$/, "").split("/").slice(1);
  const [environmentId, threadId] =
    parts.length === 2 && !NOT_A_THREAD.has(parts[0]!)
      ? [decoded(parts[0]), decoded(parts[1])]
      : parts.length === 3 && parts[0] === "threads"
        ? [decoded(parts[1]), decoded(parts[2])]
        : [null, null];
  return {
    stray:
      environmentId === null || threadId === null
        ? null
        : scopeThreadRef(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
  };
}

/**
 * Avalon has no code mode: in the Avalon web app any T3 Code coding address opens Avalon's home instead,
 * and a coding settings page opens Avalon's Settings.
 */
export function redirectCodingToAvalon(pathname: string, avalonOnly = AVALON_WEB_ONLY) {
  if (!avalonOnly) return;
  const landing = avalonCodingLanding(pathname);
  if (landing === null) return;
  const { stray } = landing;
  throw redirect({
    to: "/avalon",
    replace: true,
    ...(landing.settings ? { search: { settings: "" } } : {}),
    ...(stray === null
      ? {}
      : {
          state: {
            avalonStrayThread: { environmentId: stray.environmentId, threadId: stray.threadId },
          },
        }),
  });
}

/**
 * The root route's first step: an address from before the rename opens under today's name, an
 * invite link opens as a guest link does, and coding addresses go home.
 */
export function avalonRootLanding({ pathname, href }: Pick<ParsedLocation, "pathname" | "href">) {
  if (/^\/kin(?:\/|$)/.test(pathname))
    throw redirect({ href: href.replace(/^\/kin/, "/avalon"), replace: true });
  if (pathname === AVALON_INVITE_LINK_PATH) return { authGateState: { status: "guest" as const } };
  redirectCodingToAvalon(pathname);
  return null;
}
