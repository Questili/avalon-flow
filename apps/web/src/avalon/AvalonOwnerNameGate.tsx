import { avalonOwnerNameAskedKey } from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonOwnerToName } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonMeIn } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useLocation } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { isDismissedLocally, setDismissedLocally } from "./avalonOnboardingDismissed";
import { useAvalonProfiles } from "./avalonPictures";
import { avalonSettingsSectionIn } from "./avalonSettingsAddress";
import { avalonHostTarget, useAvalonHost } from "./useAvalonHost";

const AvalonOwnerNameDialogLazy = avalonLazy(() =>
  import("./AvalonOwnerNameDialog").then((module) => ({ default: module.AvalonOwnerNameDialog })),
);

/** Asks an owner still called "Owner" for their name, once in this browser. */
export function AvalonOwnerNameGate() {
  const host = useAvalonHost();
  const target = avalonHostTarget(host);
  const result = useAvalonProfiles(target?.environmentId ?? null, target?.orgId ?? null);
  // Settings holds the profile itself, so the question waits until it is closed.
  const inSettings = useLocation({
    select: (location) => avalonSettingsSectionIn(location.searchStr) !== null,
  });
  const [asked, setAsked] = useState<string | null>(null);
  if (target === null || inSettings) return null;
  const profile = avalonOwnerToName(
    result === null ? null : Option.getOrNull(AsyncResult.value(result)),
    avalonMeIn(host, target.orgId),
  );
  if (profile === null) return null;
  const key = avalonOwnerNameAskedKey(target.environmentId, target.orgId, profile.personId);
  if (asked === key || isDismissedLocally(key)) return null;
  const done = () => {
    setDismissedLocally(key);
    setAsked(key);
  };
  return (
    <AvalonLazy line fallback={null} onDismiss={() => setAsked(key)}>
      <AvalonOwnerNameDialogLazy key={key} {...target} personId={profile.personId} onDone={done} />
    </AvalonLazy>
  );
}
