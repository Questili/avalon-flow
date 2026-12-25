import { avalonAccessEndedCopy } from "@t3tools/client-runtime/avalon/avalonJoin";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import { AVALON_DEAD_END } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { M } from "gt-react-native";

import {
  AVALON_ONLY_NO_HOST,
  AVALON_ONLY_UNAUTHORIZED,
  AVALON_ONLY_UNPAIRED,
  AVALON_ONLY_UNREACHABLE,
  AVALON_SIGNED_OUT,
  AVALON_TEAMMATE_NO_HOST,
  AVALON_TEAMMATE_UNREACHABLE,
} from "../avalonOnlyCopy";

const ACCESS_ENDED = avalonAccessEndedCopy("phone");

export type AvalonSignedOutRoute = "AvalonJoin" | "SettingsEnvironments";

export interface AvalonSignedOutView {
  readonly title: string;
  readonly detail: string;
  readonly primaryLabel: string;
  readonly primaryRoute: AvalonSignedOutRoute;
  readonly recoveryLabel: string | null;
  readonly recoveryRoute: "AvalonRecover" | null;
}

export type AvalonSignedOutReason =
  | { readonly kind: "ownerSignedOut" }
  | { readonly kind: "teammateEnded" }
  | { readonly kind: "unpaired"; readonly avalonOnly: boolean }
  | { readonly kind: "unauthorized"; readonly teammate: boolean; readonly avalonOnly: boolean }
  | {
      readonly kind: "noHost";
      readonly teammate: boolean;
      readonly avalonOnly: boolean;
      readonly unreachable: boolean;
    };

/**
 * Resolves copy and recovery/sign-in routes for every Avalon signed-out or unreachable state.
 * Every Avalon signed-out state routes to `AvalonJoin` (which accepts invite links, pairing
 * links/codes, and recovery codes) and exposes a direct `"Use a recovery code"` path.
 */
export function avalonSignedOutView(reason: AvalonSignedOutReason, m: M): AvalonSignedOutView {
  const recovery = {
    recoveryLabel: m(AVALON_RECOVERY_COPY.entry),
    recoveryRoute: "AvalonRecover" as const,
  };
  switch (reason.kind) {
    case "ownerSignedOut":
      return {
        title: m(AVALON_SIGNED_OUT.title),
        detail: m(AVALON_SIGNED_OUT.detail),
        primaryLabel: m(AVALON_SIGNED_OUT.action),
        primaryRoute: "AvalonJoin",
        ...recovery,
      };
    case "teammateEnded":
      return {
        title: m(ACCESS_ENDED.title),
        detail: m(ACCESS_ENDED.detail),
        primaryLabel: m(ACCESS_ENDED.action),
        primaryRoute: "AvalonJoin",
        ...recovery,
      };
    case "unpaired":
      if (reason.avalonOnly) {
        return {
          title: AVALON_ONLY_UNPAIRED.title,
          detail: AVALON_ONLY_UNPAIRED.detail,
          primaryLabel: m(AVALON_ONLY_UNPAIRED.actionLabel),
          primaryRoute: "AvalonJoin",
          ...recovery,
        };
      }
      return {
        title: m(AVALON_DEAD_END.unpaired.title),
        detail: m(AVALON_DEAD_END.unpaired.detail),
        primaryLabel: m(AVALON_DEAD_END.unpaired.action ?? AVALON_SIGNED_OUT.action),
        primaryRoute: "SettingsEnvironments",
        recoveryLabel: null,
        recoveryRoute: null,
      };
    case "unauthorized":
      if (reason.teammate) {
        return {
          title: m(ACCESS_ENDED.title),
          detail: m(ACCESS_ENDED.detail),
          primaryLabel: m(ACCESS_ENDED.action),
          primaryRoute: "AvalonJoin",
          ...recovery,
        };
      }
      return {
        title: reason.avalonOnly
          ? AVALON_ONLY_UNAUTHORIZED.title
          : m(AVALON_DEAD_END.unauthorized.title),
        detail: reason.avalonOnly
          ? m(AVALON_ONLY_UNAUTHORIZED.detail)
          : m(AVALON_DEAD_END.unauthorized.detail),
        primaryLabel: m(AVALON_SIGNED_OUT.action),
        primaryRoute: "AvalonJoin",
        ...recovery,
      };
    case "noHost":
      if (reason.teammate) {
        const copy = reason.unreachable ? AVALON_TEAMMATE_UNREACHABLE : AVALON_TEAMMATE_NO_HOST;
        return {
          title: copy.title,
          detail: copy.detail,
          primaryLabel: AVALON_TEAMMATE_UNREACHABLE.actionLabel,
          primaryRoute: "AvalonJoin",
          ...recovery,
        };
      }
      if (reason.avalonOnly) {
        const copy = reason.unreachable ? AVALON_ONLY_UNREACHABLE : AVALON_ONLY_NO_HOST;
        return {
          title: copy.title,
          detail: reason.unreachable ? m(copy.detail) : copy.detail,
          primaryLabel: m(copy.actionLabel),
          primaryRoute: "AvalonJoin",
          ...recovery,
        };
      }
      return {
        title: m(AVALON_DEAD_END.noHost.title),
        detail: m(AVALON_DEAD_END.noHost.detail),
        primaryLabel: m(AVALON_DEAD_END.noHost.action ?? AVALON_SIGNED_OUT.action),
        primaryRoute: "SettingsEnvironments",
        recoveryLabel: null,
        recoveryRoute: null,
      };
  }
}
