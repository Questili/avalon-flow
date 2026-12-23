import { kinOwnerNameAskedKey } from "@t3tools/client-runtime/kin/kinOnboarding";
import { kinOwnerToName } from "@t3tools/client-runtime/kin/kinProfiles";
import { kinMeIn } from "@t3tools/client-runtime/kin/kinScreenState";
import { useLocation } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { kinLazy, KinLazy } from "./KinLazy";
import { isDismissedLocally, setDismissedLocally } from "./kinOnboardingDismissed";
import { useKinProfiles } from "./kinPictures";
import { kinSettingsSectionIn } from "./kinSettingsAddress";
import { kinHostTarget, useKinHost } from "./useKinHost";

const KinOwnerNameDialogLazy = kinLazy(() =>
  import("./KinOwnerNameDialog").then((module) => ({ default: module.KinOwnerNameDialog })),
);

/** Asks an owner still called "Owner" for their name, once in this browser. */
export function KinOwnerNameGate() {
  const host = useKinHost();
  const target = kinHostTarget(host);
  const result = useKinProfiles(target?.environmentId ?? null, target?.orgId ?? null);
  // Settings holds the profile itself, so the question waits until it is closed.
  const inSettings = useLocation({
    select: (location) => kinSettingsSectionIn(location.searchStr) !== null,
  });
  const [asked, setAsked] = useState<string | null>(null);
  if (target === null || inSettings) return null;
  const profile = kinOwnerToName(
    result === null ? null : Option.getOrNull(AsyncResult.value(result)),
    kinMeIn(host, target.orgId),
  );
  if (profile === null) return null;
  const key = kinOwnerNameAskedKey(target.environmentId, target.orgId, profile.personId);
  if (asked === key || isDismissedLocally(key)) return null;
  const done = () => {
    setDismissedLocally(key);
    setAsked(key);
  };
  return (
    <KinLazy line fallback={null} onDismiss={() => setAsked(key)}>
      <KinOwnerNameDialogLazy {...target} personId={profile.personId} onDone={done} />
    </KinLazy>
  );
}
