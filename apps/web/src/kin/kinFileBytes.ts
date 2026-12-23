import { kinFilesRefusal } from "@t3tools/client-runtime/kin/kinFiles";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinFileItem, KinOrgId } from "@t3tools/contracts";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinFileDownloadUrl } from "./kinFileDownload";
import { kinFiles } from "./useKinFiles";

/** What the host says of the file now: its name, type and stored size, before any bytes move. */
export async function kinOpenFile(
  environmentId: EnvironmentId,
  orgId: KinOrgId,
  item: KinFileItem,
  failed: string,
) {
  const answer = await runKinCommand(appAtomRegistry, kinFiles.get, {
    environmentId,
    input: { orgId, id: item.id },
  });
  if (answer._tag !== "Success")
    return {
      _tag: "refused" as const,
      message: kinFilesRefusal(squashAtomCommandFailure(answer), failed),
    };
  const open = answer.value.open;
  if (open === undefined) return { _tag: "refused" as const, message: failed };
  return { _tag: "open" as const, ...open };
}

/** The file's bytes, read with this browser's own session as Download reads them. */
export async function kinFetchFile(
  environmentId: EnvironmentId,
  open: { readonly url: string; readonly name: string; readonly mimeType: string },
  failed: string,
) {
  const link = await kinFileDownloadUrl(environmentId, open.url);
  const response =
    link === null ? null : await fetch(link, { credentials: "include" }).catch(() => null);
  const blob = response?.ok === true ? await response.blob().catch(() => null) : null;
  if (blob === null) return { _tag: "refused" as const, message: failed };
  return {
    _tag: "read" as const,
    body: new File([blob], open.name, { type: open.mimeType }),
  };
}
