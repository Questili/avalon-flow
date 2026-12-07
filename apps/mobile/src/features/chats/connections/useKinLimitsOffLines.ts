import { useAtomValue } from "@effect/atom-react";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinLimitsOffLines } from "@t3tools/client-runtime/kin/kinLimitsOff";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";

/** What a limit's row says instead of its control while the host switches limits off. */
export function useKinLimitsOffLines(environmentId: EnvironmentId): ReadonlyArray<string> {
  const viewer = useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId));
  return kinLimitsOffLines(viewer, useMessages());
}
