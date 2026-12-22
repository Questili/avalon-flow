import { avalonSpaceRowOpen } from "@t3tools/client-runtime/avalon/avalonSpaceRowOpen";
import { avalonWorkEntryKind } from "@t3tools/client-runtime/avalon/avalonWork";
import { useNavigate } from "@tanstack/react-router";
import { avalonRecordPlace } from "../avalonPlaces";
import {
  useAvalonOpensClients,
  useAvalonOwnerLevel,
  useAvalonPlaceReach,
} from "../useAvalonOwnerLevel";
import { useAvalonSectionOn } from "../useAvalonShell";
import type { AvalonSpaceListBlock, AvalonSpaceRow } from "@t3tools/contracts";
import type { Kit } from "./kit";

export function useSpaceRowOpener(kit: Kit, block: Pick<AvalonSpaceListBlock, "opens" | "source">) {
  const navigate = useNavigate();
  const { environmentId, orgId } = kit.target;
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const places = useAvalonPlaceReach(environmentId);
  const reach = {
    clients: useAvalonOpensClients(environmentId),
    money: ownerLevel || places?.money === true,
    deals: useAvalonSectionOn(environmentId, "deals"),
  };
  return (row: AvalonSpaceRow) => {
    const to = avalonSpaceRowOpen(block, row.key, reach);
    if (to === null) return undefined;
    if (to._tag === "page") return () => kit.open(to.page, to.key);
    // A list's own entry has no Space of its own: it opens on this one, whose close returns here.
    if (to.kind === "task" && avalonWorkEntryKind(to.key).place === "Lists")
      return () => kit.open("task", to.key);
    // Pushed over the Space, so the record's close (or Back) returns to it.
    return () =>
      void navigate({
        ...avalonRecordPlace({ kind: to.kind === "deal" ? "task" : to.kind, key: to.key }),
        params: { environmentId, orgId },
        state: { avalonRecordPushed: true },
      });
  };
}
