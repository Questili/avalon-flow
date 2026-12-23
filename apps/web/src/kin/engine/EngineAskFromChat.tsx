import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { useState } from "react";

import type { KinWorkTarget } from "../useKinWork";
import { useKinHostAt } from "../useKinHost";
import { EngineAskPeople } from "./EngineAskPeople";

/** Asks whoever just published from a card who should have it, once. */
export function EngineAskFromChat(props: {
  readonly target: KinWorkTarget;
  readonly spaces: ReadonlyArray<string>;
}) {
  const [asking, setAsking] = useState(true);
  const online = kinHostLink(useKinHostAt(props.target.environmentId)) === "connected";
  return asking ? (
    <EngineAskPeople {...props} online={online} over onDone={() => setAsking(false)} />
  ) : null;
}
