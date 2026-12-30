import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonEngineArchived } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react";
import { RotateCwIcon } from "lucide-react";

import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEngineArchive } from "./avalonEngineGovernHooks";

/**
 * The archived Spaces in the sidebar, for whoever runs the company; none, and nothing asked, for
 * anyone else. A read that failed says so in their place, as none there would mean none.
 */
export function EngineArchivedSpaces(props: {
  readonly target: AvalonWorkTarget;
  readonly children: (spaces: ReadonlyArray<AvalonEngineArchived>) => React.ReactNode;
}) {
  return useAvalonOwnerLevel(props.target.environmentId) ? (
    <OwnersArchived {...props} />
  ) : (
    props.children([])
  );
}

function OwnersArchived(props: React.ComponentProps<typeof EngineArchivedSpaces>) {
  const { archived, refresh } = useAvalonEngineArchive(props.target);
  const gt = useGT();
  const m = useMessages();
  if (archived._tag === "failed")
    return (
      <SidebarMenuItem>
        <SidebarMenuButton onClick={refresh} title={m(AVALON_RETRY)} data-engine-archived-failed>
          <RotateCwIcon />
          <span className="min-w-0 flex-1 truncate font-normal">
            {gt`Couldn't load archived Spaces`}
          </span>
          <span className="shrink-0 text-xs text-sidebar-muted-foreground">{m(AVALON_RETRY)}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  return props.children(archived._tag === "ready" ? archived.value.spaces : []);
}
