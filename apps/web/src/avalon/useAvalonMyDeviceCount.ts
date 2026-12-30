import { useAtomValue } from "@effect/atom-react";
import { avalonActiveDevices } from "@t3tools/client-runtime/avalon/avalonDevices";
import type { AvalonPeopleListDevicesResult } from "@t3tools/contracts/avalonPeople";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { avalonClient } from "./avalonClient";
import type { AvalonSettingsTarget } from "./settings/avalonSettingsTarget";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonMe } from "./useAvalonMe";

const noDevices: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListDevicesResult, unknown>> =
  Atom.make(AsyncResult.initial());

/** How many devices are signed in as this person now; null until the host has said. */
export function useAvalonMyDeviceCount({ environmentId, orgId }: AvalonSettingsTarget) {
  const personId = useAvalonMe(environmentId, orgId);
  const read = useAtomValue(
    personId === null
      ? noDevices
      : avalonClient.devices({ environmentId, input: { orgId, personId } }),
  );
  const nowMs = useNowMinuteMs();
  const listed = Option.getOrNull(AsyncResult.value(read));
  return listed === null ? null : avalonActiveDevices(listed.devices, nowMs).length;
}
