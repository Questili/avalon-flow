import { AVALON_FILES, avalonFolderReadersText } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import { useLocale, useMessages } from "gt-react";
import { UsersIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { useAvalonFolderReaders } from "./useAvalonFiles";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Who can see the folder on screen, said before anything is put in it. */
export function AvalonFolderReaders(
  props: AvalonWorkTarget & {
    readonly folderId: AvalonFileId;
    readonly top: boolean;
    readonly me: string | null;
  },
) {
  const m = useMessages();
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const readers = useAvalonFolderReaders(props, props.folderId);
  const line =
    readers === null
      ? null
      : avalonFolderReadersText(readers, { me: props.me, locale, top: props.top, all }, m);
  // Its height is kept while the host works it out, so the rows under it don't move.
  return (
    <div className="mx-auto flex min-h-7 w-full max-w-4xl shrink-0 items-start gap-2 px-6 pt-2 text-sm text-muted-foreground">
      {line === null ? null : (
        <>
          <UsersIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 text-pretty wrap-anywhere">{line.text}</p>
          {line.more || all ? (
            <Button
              size="xs"
              variant="link"
              className="-mt-0.5 shrink-0"
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {m(all ? AVALON_FILES.showLess : AVALON_FILES.showMore)}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
