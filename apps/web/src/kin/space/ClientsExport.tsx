import { useAtomValue } from "@effect/atom-react";
import { kinContactListOfClients } from "@t3tools/client-runtime/kin/kinMarketing";
import {
  KIN_CLIENTS_DEFAULT_FILTER,
  kinClientsChosenAtom,
  kinClientsChosenKey,
  kinClientsQuery,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import { DownloadIcon } from "lucide-react";

import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { kinClient } from "../kinClient";
import { useKinExportList } from "../KinMarketing";
import { useKinProspectsHome } from "../useKinSpace";
import type { KinWorkTarget } from "../useKinWork";
import { SpaceToolButton } from "./SpaceTool";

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
  const { target } = props;
  const { environmentId, orgId } = target;
  const exporter = useKinExportList(target);
  const prospectsElsewhere = useKinProspectsHome(target);
  const permitted = useAtomValue(kinClient.workContactsExport.permissionAtom(environmentId));
  if (!permitted) return null;
  const run = async () => {
    const chosen = appAtomRegistry.get(
      kinClientsChosenAtom(kinClientsChosenKey(environmentId, props.me)),
    );
    const failed = await exporter.run(
      kinContactListOfClients(
        kinClientsQuery(
          orgId,
          { ...(chosen ?? KIN_CLIENTS_DEFAULT_FILTER), text: "" },
          { prospectsElsewhere: prospectsElsewhere === true },
        ),
      ),
    );
    if (failed !== null) toastManager.add({ type: "error", title: failed });
  };
  const disabled = props.disabled === true || exporter.state === "busy";
  return (
    <SpaceToolButton
      same="exportClients"
      label={props.label}
      icon={DownloadIcon}
      compact={props.compact}
      disabled={disabled}
      onClick={() => void run()}
    />
  );
}
