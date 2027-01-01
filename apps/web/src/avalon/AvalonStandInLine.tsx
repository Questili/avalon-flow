import { useMessages } from "gt-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_USE_THIS_HOST,
  avalonStandInLine,
  avalonStandInMessage,
} from "@t3tools/client-runtime/avalon/avalonHost";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WifiOffIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import { environmentPresentations } from "../state/presentation";
import { chooseAvalonHost, avalonCachedOrgs, useAvalonHost } from "./useAvalonHost";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonReconnect } from "./useAvalonReconnect";

const NO_HOST = "" as EnvironmentId;

export function AvalonStandInBanner(props: {
  readonly message: string;
  readonly retryLabel: string;
  /** The last press is still being tried. */
  readonly retrying?: boolean;
  readonly onRetry: () => void;
  readonly onMakeDefault: () => void;
  readonly className?: string | undefined;
}) {
  return (
    <div role="status" className={cn(props.className, "text-left")}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-2">
          <WifiOffIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 text-foreground/90">{props.message}</span>
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="secondary"
            disabled={props.retrying === true}
            onClick={props.onRetry}
          >
            {props.retrying === true ? <Spinner /> : null}
            {props.retryLabel}
          </Button>
          <Button size="xs" variant="outline" onClick={props.onMakeDefault}>
            {AVALON_USE_THIS_HOST}
          </Button>
        </span>
      </div>
    </div>
  );
}

/**
 * "Connected to Studio Mac. Office Mac is offline." while another computer's Avalon stands in, with
 * a retry for the usual one and a way to make the one showing the default. `environmentId` limits
 * it to a view showing that computer's Avalon.
 */
export function AvalonStandInLine(props: {
  readonly environmentId?: EnvironmentId;
  readonly className?: string;
}) {
  const m = useMessages();
  const host = useAvalonHost();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const ownerLevel = useAvalonOwnerLevel(host._tag === "host" ? host.environmentId : NO_HOST);
  const line = avalonStandInLine(
    host,
    (id) => presentations.get(id)?.entry.target.label ?? null,
    ownerLevel,
    host._tag === "host" && host.standInFor !== undefined
      ? avalonCachedOrgs(host.standInFor)
      : null,
  );
  const { status, reconnect } = useAvalonReconnect(line?.usual ?? null);
  if (line === null || reconnect === null || host._tag !== "host") return null;
  if (props.environmentId !== undefined && props.environmentId !== host.environmentId) return null;
  return (
    <AvalonStandInBanner
      message={avalonStandInMessage(line.message, status === "failed")}
      retryLabel={m(AVALON_RETRY)}
      retrying={status === "pending"}
      onRetry={reconnect}
      onMakeDefault={() => chooseAvalonHost(line.shown)}
      className={props.className}
    />
  );
}
