import { useAtomValue } from "@effect/atom-react";
import {
  kinClientsChosenAtom,
  kinClientsChosenKey,
  kinExportClientsInput,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import { DownloadIcon } from "lucide-react";

import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { kinClient } from "../kinClient";
import { useKinExportList } from "../KinMarketing";
import { useKinProspectsHome } from "../useKinSpace";
import type { KinWorkTarget } from "../useKinWork";
import { SpaceToolButton } from "./SpaceTool";

/** Exports Clients using this viewer's last chosen filter and Prospects dock state. */
export function useKinExportClients(
  target: KinWorkTarget,
  me: Parameters<typeof kinClientsChosenKey>[1],
) {
  const { environmentId, orgId } = target;
  const exporter = useKinExportList(target);
  const prospectsElsewhere = useKinProspectsHome(target);
  return {
    busy: exporter.state === "busy",
    run: async () => {
      const chosen = appAtomRegistry.get(
        kinClientsChosenAtom(kinClientsChosenKey(environmentId, me)),
      );
      const failed = await exporter.run(
        kinExportClientsInput({
          orgId,
          chosen,
          prospectsElsewhere: prospectsElsewhere === true,
        }),
      );
      if (failed !== null) toastManager.add({ type: "error", title: failed });
    },
  };
}

/**
 * Clients' Export, as the home's own tool or a layout's command: one button per header, the
 * list as this reader has it narrowed, for whoever the home offers it to.
 */
export function ClientsExport(props: {
  readonly target: KinWorkTarget;
  readonly me: Parameters<typeof kinClientsChosenKey>[1];
  readonly label: string;
  readonly compact?: boolean;
  readonly disabled?: boolean;
}) {
  const exporter = useKinExportClients(props.target, props.me);
  const permitted = useAtomValue(
    kinClient.workContactsExport.permissionAtom(props.target.environmentId),
  );
  if (!permitted) return null;
  return (
    <SpaceToolButton
      same="exportClients"
      label={props.label}
      icon={DownloadIcon}
      compact={props.compact}
      disabled={props.disabled === true || exporter.busy}
      onClick={() => void exporter.run()}
    />
  );
}
