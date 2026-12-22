import {
  AVALON_FILES,
  avalonFileRow,
  avalonFilesSorted,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_CLIENT_PAGE,
  avalonClientNewestFile,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import type { AvalonFileItem, AvalonRecordKey } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { FileIcon, FileImageIcon, FileTextIcon, FolderIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AVALON_PLACE_PATH } from "./avalonPlaces";
import { AvalonLoadFailed, AvalonWorkSection } from "./AvalonWorkParts";
import { useNowMinuteMs } from "./useAvalonClock";
import { avalonFiles, useAvalonFilesUnder } from "./useAvalonFiles";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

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
export function AvalonFileList(
  props: AvalonWorkTarget & {
    readonly filedUnder: AvalonRecordKey;
    readonly directory: AvalonWorkDirectory;
    /** How many rows show before "All in Files". */
    readonly shown: number;
    readonly fold?: boolean;
  },
) {
  const m = useMessages();
  const navigate = useNavigate();
  const now = new Date(useNowMinuteMs());
  const result = useAvalonFilesUnder(props, props.filedUnder);
  const held = Option.getOrNull(AsyncResult.value(result));
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const open = (item: AvalonFileItem) =>
    void navigate({
      to: AVALON_PLACE_PATH.files,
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
      <AvalonWorkSection title={m(AVALON_FILES.title)}>
        <AvalonLoadFailed
          what={m(AVALON_FILES.filedUnderFailed)}
          cause={result.cause}
          onRetry={() =>
            appAtomRegistry.refresh(
              avalonFiles.list({
                environmentId: props.environmentId,
                input: { orgId: props.orgId, filedUnder: props.filedUnder },
              }),
            )
          }
        />
      </AvalonWorkSection>
    );
  }
  if (props.fold && held.items.length === 0) return null;
  const items = avalonFilesSorted(held.items, props.fold ? "newest" : "nameAsc");
  const folder = held.folder;
  const shown = folder === undefined ? items : items.slice(0, props.shown);
  const section = props.fold
    ? {
        title: m(AVALON_FILES.title),
        fold: {
          summary: AVALON_CLIENT_PAGE.filesSummary(
            items.length,
            avalonClientNewestFile(
              items.map((item) => ({ title: item.name, updatedAt: item.changedAt })),
              now,
            ),
          ),
        },
      }
    : {
        title:
          items.length === 0 ? m(AVALON_FILES.title) : `${m(AVALON_FILES.title)} · ${items.length}`,
      };
  return (
    <AvalonWorkSection {...section}>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m(AVALON_FILES.filedUnderEmpty)}</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {shown.map((item) => {
            const row = avalonFileRow(item, props.directory.names, now, m);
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
              void navigate({ to: AVALON_PLACE_PATH.files, params, search: { folder: folder.id } })
            }
          >
            {m(AVALON_FILES.allInFiles)}
          </Button>
        </div>
      )}
    </AvalonWorkSection>
  );
}
