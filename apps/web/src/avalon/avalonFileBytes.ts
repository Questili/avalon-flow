import { avalonFilesRefusal } from "@t3tools/client-runtime/avalon/avalonFiles";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonFileDownloadUrl } from "./avalonFileDownload";
import { avalonFiles } from "./useAvalonFiles";

/** What the host says of the file now: its name, type and stored size, before any bytes move. */
export async function avalonOpenFile(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  item: AvalonFileItem,
  failed: string,
) {
  const answer = await runAvalonCommand(appAtomRegistry, avalonFiles.get, {
    environmentId,
    input: { orgId, id: item.id },
  });
  if (answer._tag !== "Success")
    return {
      _tag: "refused" as const,
      message: avalonFilesRefusal(squashAtomCommandFailure(answer), failed),
    };
  const open = answer.value.open;
  if (open === undefined) return { _tag: "refused" as const, message: failed };
  return { _tag: "open" as const, ...open };
}

/** The file's bytes, read with this browser's own session as Download reads them. */
export async function avalonFetchFile(
  environmentId: EnvironmentId,
  open: { readonly url: string; readonly name: string; readonly mimeType: string },
  failed: string,
) {
  const link = await avalonFileDownloadUrl(environmentId, open.url);
  const response =
    link === null ? null : await fetch(link, { credentials: "include" }).catch(() => null);
  const blob = response?.ok === true ? await response.blob().catch(() => null) : null;
  if (blob === null) return { _tag: "refused" as const, message: failed };
  return {
    _tag: "read" as const,
    body: new File([blob], open.name, { type: open.mimeType }),
  };
}
