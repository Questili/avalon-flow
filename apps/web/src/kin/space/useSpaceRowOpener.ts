import { kinSpaceRowOpen } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import { kinWorkEntryKind } from "@t3tools/client-runtime/kin/kinWork";
import { useNavigate } from "@tanstack/react-router";
import { kinRecordPlace } from "../kinPlaces";
import { useKinOpensClients, useKinOwnerLevel, useKinPlaceReach } from "../useKinOwnerLevel";
import { useKinSectionOn } from "../useKinShell";
import type { KinSpaceListBlock, KinSpaceRow } from "@t3tools/contracts";
import type { Kit } from "./kit";

export function useSpaceRowOpener(kit: Kit, block: Pick<KinSpaceListBlock, "opens" | "source">) {
  const navigate = useNavigate();
  const { environmentId, orgId } = kit.target;
  const ownerLevel = useKinOwnerLevel(environmentId);
  const places = useKinPlaceReach(environmentId);
  const reach = {
    clients: useKinOpensClients(environmentId),
    money: ownerLevel || places?.money === true,
    deals: useKinSectionOn(environmentId, "deals"),
  };
  return (row: KinSpaceRow) => {
    const to = kinSpaceRowOpen(block, row.key, reach);
    if (to === null) return undefined;
    if (to._tag === "page") return () => kit.open(to.page, to.key);
    // A list's own entry has no Space of its own: it opens on this one, whose close returns here.
    if (to.kind === "task" && kinWorkEntryKind(to.key).place === "Lists")
      return () => kit.open("task", to.key);
    // Pushed over the Space, so the record's close (or Back) returns to it.
    return () =>
      void navigate({
        ...kinRecordPlace({ kind: to.kind === "deal" ? "task" : to.kind, key: to.key }),
        params: { environmentId, orgId },
        state: { kinRecordPushed: true },
      });
  };
}
