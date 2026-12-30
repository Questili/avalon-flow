import {
  AVALON_ENGINE_FILES,
  avalonPickedPart,
  avalonRecordFileLook,
} from "@t3tools/client-runtime/avalon/engine/files";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { FolderOpenIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { Spinner } from "../../components/ui/spinner";
import { AvalonFileMark } from "../AvalonFileMark";
import { avalonFiles, useAvalonFilesSearch } from "../useAvalonFiles";
import type { AvalonWorkTarget } from "../useAvalonWork";

/** A file already in the company's Files: the recent ones, or any found by name. */
export function EngineFilePick(props: {
  readonly target: AvalonWorkTarget;
  readonly held: ReadonlyArray<AvalonCellPart>;
  readonly disabled: boolean;
  readonly onPick: (part: AvalonCellPart) => void;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={props.disabled}
        render={<Button type="button" size="xs" variant="outline" />}
      >
        <FolderOpenIcon />
        {m(AVALON_ENGINE_FILES.fromFiles)}
      </PopoverTrigger>
      <PopoverPopup width="md" align="start" padding="compact">
        <Choices
          {...props}
          onPick={(part) => {
            setOpen(false);
            props.onPick(part);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

function Choices(props: Parameters<typeof EngineFilePick>[0]) {
  const { target, held } = props;
  const m = useMessages();
  const recentAtom = avalonFiles.list({
    environmentId: target.environmentId,
    input: { orgId: target.orgId, view: "recent" },
  });
  const result = useAtomValue(recentAtom);
  const again = useAtomRefresh(recentAtom);
  const recent = Option.getOrNull(AsyncResult.value(result));
  const search = useAvalonFilesSearch(target, m);
  const found: ReadonlyArray<AvalonFileItem> | null = search.searching
    ? (search.hits?.items.map((hit) => hit.item) ?? null)
    : (recent?.items ?? null);
  const failed = search.searching
    ? (search.hits?.problem ?? null)
    : recent === null && AsyncResult.isFailure(result)
      ? m(AVALON_FILES.openFailed)
      : null;
  const files = found?.filter(
    (one) =>
      one.kind === "file" && one.doc === undefined && !held.some((other) => other.id === one.id),
  );
  return (
    <div className="flex flex-col gap-2">
      <Input
        autoFocus
        size="sm"
        type="search"
        aria-label={m(AVALON_FILES.search)}
        placeholder={m(AVALON_FILES.search)}
        value={search.query}
        maxLength={200}
        onChange={(event) => search.setQuery(event.target.value)}
        onKeyDown={(event) => {
          // A form around this must not be sent by the search.
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      {failed !== null ? (
        <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
          <span>{failed}</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={search.searching ? search.refresh : again}
          >
            {m(AVALON_RETRY)}
          </Button>
        </div>
      ) : files === undefined ? (
        <div className="flex justify-center py-4" role="status">
          <Spinner className="size-4" />
          <span className="sr-only">{m(AVALON_FILES.searching)}</span>
        </div>
      ) : files.length === 0 ? (
        <p className="px-1 py-2 text-xs text-muted-foreground">
          {m(search.searching ? AVALON_FILES.searchNothing : AVALON_ENGINE_FILES.noneRecent)}
        </p>
      ) : (
        <ul className="-mx-1 flex max-h-64 flex-col overflow-y-auto">
          {files.map((item) => {
            const part = avalonPickedPart(item);
            const look = avalonRecordFileLook(part, m);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-md px-2 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                  onClick={() => props.onPick(part)}
                >
                  <AvalonFileMark size="record" icon={look.icon} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span dir="auto" className="line-clamp-2 text-sm text-foreground wrap-anywhere">
                      {item.name}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">{look.line}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
