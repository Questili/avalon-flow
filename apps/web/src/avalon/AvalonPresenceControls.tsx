import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";

import { formatWorkingTimerNow } from "../components/chat/TimelineWorkGroupRows.logic";
import { tickTextContent } from "../lib/tickTextContent";

/** Elapsed time since `createdAt` on the host's clock, ticking without re-rendering. */
export function AvalonWorkingTimer(props: {
  readonly createdAt: string;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  return (
    <span
      ref={tickTextContent(
        () => formatWorkingTimerNow(props.createdAt, props.environmentId, m),
        true,
      )}
      className="tabular-nums"
    />
  );
}
