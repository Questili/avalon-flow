import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import type { KinEngineNeed } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon } from "lucide-react";

import { Button } from "../../components/ui/button";

/** A connected app a Space works with: there already, or the way to connect it. */
export function NeedRow(props: { readonly need: KinEngineNeed; readonly onConnect: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { need } = props;
  if (need.ready)
    return (
      <p className="flex items-center gap-1.5 text-sm">
        <CheckIcon className="size-4 shrink-0 text-success-foreground" aria-hidden />
        <span className="min-w-0 wrap-anywhere">{gt`Connected to ${{ app: need.label }}`}</span>
      </p>
    );
  return (
    <div className="flex items-start justify-between gap-3" data-engine-need={need.need}>
      <div className="min-w-0">
        <p className="text-sm wrap-anywhere">{gt`Needs ${{ app: need.label }}`}</p>
        <p className="text-xs text-muted-foreground">{m(KIN_ENGINE_PAGE_COPY.needsWait)}</p>
      </div>
      <Button
        size="xs"
        variant="outline"
        aria-label={gt`Connect ${{ app: need.label }}`}
        onClick={props.onConnect}
      >
        {gt`Connect`}
      </Button>
    </div>
  );
}
