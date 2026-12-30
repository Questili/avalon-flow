import {
  avalonImportFileName,
  AVALON_IMPORT_FILE,
  type AvalonImportGiven,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  avalonImportBase64,
  avalonImportTooBig,
} from "@t3tools/client-runtime/avalon/avalonImport";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { getMessages } from "gt-react";

import { resolveAssetUrl } from "../../assets/assetUrls";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { assetEnvironment } from "../../state/assets";
import { environmentSession } from "../../state/session";
import { avalonFetchFile, avalonOpenFile } from "../avalonFileBytes";
import type { AvalonWorkTarget } from "../useAvalonWork";

export interface AvalonImportFileRequest {
  readonly target: AvalonWorkTarget;
  readonly file: AvalonImportGiven;
}

/** The spreadsheet whose rows are being brought into a Space, from wherever it was opened. */
export const avalonImportFileAtom = Atom.make<AvalonImportFileRequest | null>(null).pipe(
  Atom.withLabel("avalon:engine:import-file"),
);
export const closeAvalonImportFile = () => appAtomRegistry.set(avalonImportFileAtom, null);

const read = async (body: Blob) =>
  ({ ok: true, data: avalonImportBase64(new Uint8Array(await body.arrayBuffer())) }) as const;
const refused = (problem: string) => ({ ok: false, problem }) as const;

/** A file in Files; undefined when it holds no rows to import. */
export function avalonImportFromFiles(target: AvalonWorkTarget, item: AvalonFileItem) {
  if (item.kind !== "file" || item.doc !== undefined || item.trashed !== undefined)
    return undefined;
  const name = avalonImportFileName({ name: item.name, mimeType: item.mimeType ?? "" });
  if (name === null) return undefined;
  const { environmentId, orgId } = target;
  return () =>
    appAtomRegistry.set(avalonImportFileAtom, {
      target,
      file: {
        name,
        read: async () => {
          const failed = (await getMessages())(AVALON_FILES.openFailed);
          const open = await avalonOpenFile(environmentId, orgId, item, failed);
          if (open._tag === "refused") return refused(open.message);
          const tooBig = avalonImportTooBig(open.bytes);
          if (tooBig !== null) return refused(tooBig);
          const file = await avalonFetchFile(environmentId, open, failed);
          return file._tag === "refused" ? refused(file.message) : read(file.body);
        },
      },
    });
}

async function attachmentBody(environmentId: EnvironmentId, attachmentId: string) {
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "attachment", attachmentId } },
    }),
    { label: "avalon import attachment", reportFailure: false, refresh: true },
  );
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (minted._tag !== "Success" || connection._tag === "None") return null;
  const url = resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl);
  const response = url === null ? null : await fetch(url).catch(() => null);
  return response?.ok === true ? response.blob().catch(() => null) : null;
}

/** A file sent in a chat; undefined when it holds no rows to import. */
export function avalonImportFromChat(file: {
  readonly environmentId: EnvironmentId;
  readonly orgId?: string | undefined;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}) {
  const { attachmentId, environmentId, orgId } = file;
  const name = avalonImportFileName(file);
  if (name === null || orgId === undefined) return undefined;
  return () =>
    appAtomRegistry.set(avalonImportFileAtom, {
      target: { environmentId, orgId: AvalonOrgId.make(orgId) },
      file: {
        name,
        read: async () => {
          const tooBig = avalonImportTooBig(file.sizeBytes);
          if (tooBig !== null) return refused(tooBig);
          const body = await attachmentBody(environmentId, attachmentId);
          return body === null
            ? refused((await getMessages())(AVALON_IMPORT_FILE.readFailed))
            : read(body);
        },
      },
    });
}
