import { useMessages } from "gt-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_USE_THIS_HOST, avalonStandInLine } from "@t3tools/client-runtime/avalon/avalonHost";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WifiOffIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { environmentCatalog } from "../connection/catalog";
import { cn } from "../lib/utils";
import { environmentPresentations } from "../state/presentation";
import { useAtomCommand } from "../state/use-atom-command";
import { chooseAvalonHost, avalonCachedOrgs, useAvalonHost } from "./useAvalonHost";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";

const NO_HOST = "" as EnvironmentId;

export function AvalonStandInBanner(props: {
  readonly message: string;
  readonly retryLabel: string;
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
          <Button size="xs" variant="secondary" onClick={props.onRetry}>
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
  const retry = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const ownerLevel = useAvalonOwnerLevel(host._tag === "host" ? host.environmentId : NO_HOST);
  const line = avalonStandInLine(
    host,
    (id) => presentations.get(id)?.entry.target.label ?? null,
    ownerLevel,
    host._tag === "host" && host.standInFor !== undefined
      ? avalonCachedOrgs(host.standInFor)
      : null,
  );
  if (line === null || host._tag !== "host") return null;
  if (props.environmentId !== undefined && props.environmentId !== host.environmentId) return null;
  return (
    <AvalonStandInBanner
      message={line.message}
      retryLabel={m(AVALON_RETRY)}
      onRetry={() => void retry(line.usual)}
      onMakeDefault={() => chooseAvalonHost(line.shown)}
      className={props.className}
    />
  );
}
