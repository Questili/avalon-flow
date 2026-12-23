import {
  KIN_IMPORT_FILE,
  type KinImportGiven,
} from "@t3tools/client-runtime/kin/engine/importFile";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { kinImportTooBig } from "@t3tools/client-runtime/kin/kinImport";
import { KinFileId, type EnvironmentId } from "@t3tools/contracts";
import { getMessages } from "gt-react-native";

import { downloadAttachmentForPreview } from "../../../lib/attachmentDownload";
import { refreshAssetUrl } from "../../../state/assets";
import { kinFilesChatOpen, kinFilesFetchLocal } from "../state/useKinFiles";
import type { KinWorkTarget } from "../state/useKinWork";

/** Where a spreadsheet is, said in a route: a copy this phone holds, a chat's file or one in Files. */
export type KinImportFrom =
  | { readonly from: "phone"; readonly uri: string }
  | { readonly from: "chat"; readonly id: string; readonly type: string }
  | { readonly from: "files"; readonly id: string };

type Local = { readonly uri: string; readonly dispose: () => void };
const refused = (problem: string) => ({ ok: false, problem }) as const;

async function chatFile(
  environmentId: EnvironmentId,
  file: { readonly id: string; readonly type: string },
  name: string,
): Promise<Local | null> {
  const url = await refreshAssetUrl(environmentId, { _tag: "attachment", attachmentId: file.id });
  return url === null
    ? null
    : downloadAttachmentForPreview({
        url,
        attachment: { name, mimeType: file.type },
        signal: new AbortController().signal,
      });
}

/** The file a route names, read from this phone or its host only when it is checked. */
export const kinImportGiven = (
  target: KinWorkTarget,
  name: string,
  file: KinImportFrom,
): KinImportGiven => ({
  name,
  read: async () => {
    const { environmentId, orgId } = target;
    const m = await getMessages();
    let local: Local | null = null;
    try {
      if (file.from === "files") {
        const open = await kinFilesChatOpen({ environmentId, orgId, id: KinFileId.make(file.id) });
        if (open._tag === "refused") return refused(open.message);
        const tooBig = kinImportTooBig(open.bytes);
        if (tooBig !== null) return refused(tooBig);
        local = await kinFilesFetchLocal(environmentId, open.url, new AbortController().signal);
        if (local === null) return refused(m(KIN_FILES.openFailed));
      } else if (file.from === "chat") {
        local = await chatFile(environmentId, file, name);
        if (local === null) return refused(m(KIN_IMPORT_FILE.readFailed));
      } else {
        // The screen it was shared to holds the system's copy, and lets it go.
        local = { uri: file.uri, dispose: () => undefined };
      }
      const { File } = await import("expo-file-system");
      const held = new File(local.uri);
      const tooBig = kinImportTooBig(held.size ?? 0);
      if (tooBig !== null) return refused(tooBig);
      return { ok: true, data: await held.base64() };
    } catch (cause) {
      console.warn("[kin-import] could not read the file", cause);
      return refused(m(KIN_IMPORT_FILE.readFailed));
    } finally {
      local?.dispose();
    }
  },
});
