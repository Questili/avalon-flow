import { KIN_FILES, kinFileRow, kinFilesSorted } from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_CLIENT_PAGE, kinClientNewestFile } from "@t3tools/client-runtime/kin/kinWorkClients";
import type { KinFileItem, KinRecordKey } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { FileIcon, FileImageIcon, FileTextIcon, FolderIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { KIN_PLACE_PATH } from "./kinPlaces";
import { KinLoadFailed, KinWorkSection } from "./KinWorkParts";
import { useNowMinuteMs } from "./useKinClock";
import { kinFiles, useKinFilesUnder } from "./useKinFiles";
import type { KinWorkDirectory, KinWorkTarget } from "./useKinWork";

const ICON = {
  folder: FolderIcon,
  doc: FileTextIcon,
  pdf: FileTextIcon,
  image: FileImageIcon,
  file: FileIcon,
} as const;

/**
 * A client's or project's own files, on its page: what is filed in its folder in Files, each
 * opening there, and the folder itself. Only what this reader may open is listed.
 */
export function KinFileList(
  props: KinWorkTarget & {
    readonly filedUnder: KinRecordKey;
    readonly directory: KinWorkDirectory;
    /** How many rows show before "All in Files". */
    readonly shown: number;
    /** One counted row that opens the folder in Files, as a client's page shows its other parts. */
    readonly row?: boolean;
  },
) {
  const m = useMessages();
  const navigate = useNavigate();
  const now = new Date(useNowMinuteMs());
  const result = useKinFilesUnder(props, props.filedUnder);
  const held = Option.getOrNull(AsyncResult.value(result));
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const open = (item: KinFileItem) =>
    void navigate({
      to: KIN_PLACE_PATH.files,
      params,
      search:
        item.kind === "folder"
          ? { folder: item.id }
          : {
              ...(item.parentId === null ? {} : { folder: item.parentId }),
              ...(item.doc === undefined ? { file: item.id } : { doc: item.doc.key }),
            },
    });
  if (held === null) {
    if (!AsyncResult.isFailure(result)) return null;
    return (
      <KinWorkSection title={m(KIN_FILES.title)}>
        <KinLoadFailed
          what={m(KIN_FILES.filedUnderFailed)}
          cause={result.cause}
          onRetry={() =>
            appAtomRegistry.refresh(
              kinFiles.list({
                environmentId: props.environmentId,
                input: { orgId: props.orgId, filedUnder: props.filedUnder },
              }),
            )
          }
        />
      </KinWorkSection>
    );
  }
  const items = kinFilesSorted(held.items);
  const folder = held.folder;
  const shown = items.slice(0, props.shown);
  if (props.row === true)
    return (
      <KinWorkSection
        title={m(KIN_FILES.title)}
        fold={{
          summary:
            items.length === 0
              ? m(KIN_FILES.filedUnderEmpty)
              : KIN_CLIENT_PAGE.filesSummary(
                  items.length,
                  kinClientNewestFile(
                    items.map((item) => ({ title: item.name, updatedAt: item.changedAt })),
                    now,
                  ),
                ),
          ...(folder === undefined
            ? {}
            : {
                onOpen: () =>
                  void navigate({
                    to: KIN_PLACE_PATH.files,
                    params,
                    search: { folder: folder.id },
                  }),
              }),
        }}
      >
        {null}
      </KinWorkSection>
    );
  return (
    <KinWorkSection
      title={items.length === 0 ? m(KIN_FILES.title) : `${m(KIN_FILES.title)} · ${items.length}`}
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m(KIN_FILES.filedUnderEmpty)}</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {shown.map((item) => {
            const row = kinFileRow(item, props.directory.names, now, m);
            const Icon = ICON[row.icon];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-label={row.accessibilityLabel}
                  onClick={() => open(item)}
                  className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                >
                  <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm text-foreground">{row.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[row.kind, row.changed].filter((one) => one !== "").join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {folder === undefined || items.length <= shown.length ? null : (
        <div>
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              void navigate({ to: KIN_PLACE_PATH.files, params, search: { folder: folder.id } })
            }
          >
            {m(KIN_FILES.allInFiles)}
          </Button>
        </div>
      )}
    </KinWorkSection>
  );
}
