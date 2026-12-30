import {
  AVALON_FILES,
  avalonFilesProgress,
  type AvalonFilesOutcome,
  type AvalonFilesProgress,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { avalonFilesBatches, type AvalonCapture } from "./avalonFilesLocal";
import type { M } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { avalonFilesAskAgain } from "../avalonFilesAskAgain";
import {
  avalonFilesHoldDrafts,
  avalonFilesPick,
  avalonFilesReleaseUploads,
  avalonFilesUploadDrafts,
  type useAvalonFilesChanges,
} from "./useAvalonFiles";
import type { AvalonWorkTarget } from "./useAvalonWork";

type File = ReturnType<typeof useAvalonFilesChanges>["upload"];

/** Files picked for one folder, kept on the phone until they are filed or given up. */
interface Picked {
  readonly folderId: AvalonFileId;
  readonly drafts: ReadonlyArray<DraftComposerAttachment>;
  readonly letGo: () => void;
}

/** Uploads what was picked and files it; null when the person chose to keep nothing. */
async function sendPicked(
  environmentId: EnvironmentId,
  { folderId, drafts }: Picked,
  file: File,
  m: M,
  onSent: (sent: number) => void,
): Promise<AvalonFilesOutcome | null> {
  try {
    const sent = await avalonFilesUploadDrafts(environmentId, drafts, onSent);
    if (sent._tag === "failed") return { _tag: "refused", text: sent.text };
    const outcome = await file(folderId, sent.attachments, (names) =>
      avalonFilesAskAgain(names, m),
    );
    if (outcome?._tag !== "done") await avalonFilesReleaseUploads(environmentId, sent.attachments);
    return outcome;
  } catch {
    return { _tag: "refused", text: m(AVALON_FILES.uploadFailed) };
  }
}

/**
 * Adding files to a folder. A pick whose upload or filing failed is kept, so Retry sends the same
 * files with no second pick. The phone's copies go once they are filed, given up or replaced by
 * another pick, and when the page closes or the company's session ends.
 */
export function useAvalonFilesUploads(
  { environmentId }: Pick<AvalonWorkTarget, "environmentId">,
  file: File,
  onDone: (outcome: AvalonFilesOutcome) => void,
  m: M,
) {
  const kept = useRef<Picked | null>(null);
  // From the pick until its answer, so a second tap in the same tick starts nothing.
  const running = useRef(false);
  const page = useRef(new AbortController());
  const [sending, setSending] = useState<AvalonFilesProgress | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const letGo = () => {
    kept.current?.letGo();
    kept.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deletes the phone's copies when the page closes or its company's session ends
  useEffect(() => {
    // A dock tab shown again runs this anew with its last page ended.
    if (page.current.signal.aborted) page.current = new AbortController();
    const end = () => {
      page.current.abort();
      kept.current?.letGo();
      kept.current = null;
      setFailed(null);
    };
    const unsubscribe = avalonSessionEnds.onEnd((ended) => {
      if (ended.orgId !== environmentId) return;
      end();
      page.current = new AbortController();
    });
    return () => {
      unsubscribe();
      end();
    };
  }, [environmentId]);

  const send = async (picked: Picked, signal: AbortSignal) => {
    setFailed(null);
    for (const { drafts, start } of avalonFilesBatches(picked.drafts)) {
      if (signal.aborted) break;
      setSending(avalonFilesProgress(picked.drafts, start, m));
      const outcome = await sendPicked(environmentId, { ...picked, drafts }, file, m, (sent) => {
        if (!signal.aborted) setSending(avalonFilesProgress(picked.drafts, start + sent, m));
      });
      if (signal.aborted || outcome === null) break;
      if (outcome._tag !== "done") {
        kept.current = { ...picked, drafts: picked.drafts.slice(start) };
        setFailed(outcome.text);
        setSending(null);
        return;
      }
      onDone(outcome);
    }
    picked.letGo();
    setSending(null);
  };

  return {
    /** How far the send under way is; null when nothing is being sent. */
    sending,
    /** Why the last pick isn't in the folder; Retry sends it again. */
    failed,
    /** Picks files, or takes a photo, and files them in a folder; what to say when the pick itself went wrong. */
    add: async (
      folderId: AvalonFileId,
      from: "file" | "photo" | AvalonCapture,
    ): Promise<string | null> => {
      if (running.current) return null;
      running.current = true;
      // The page or the session can end while the system's picker is over it.
      const { signal } = page.current;
      const { drafts, error } = await avalonFilesPick(from);
      if (error === null && drafts.length > 0) {
        const picked = { folderId, drafts, letGo: avalonFilesHoldDrafts(drafts) };
        if (signal.aborted) picked.letGo();
        else {
          letGo();
          await send(picked, signal);
        }
      }
      running.current = false;
      return signal.aborted ? null : error;
    },
    retry: () => {
      const picked = kept.current;
      if (picked === null || running.current) return;
      running.current = true;
      // The send owns the copies now, so closing the page can't delete them under it.
      kept.current = null;
      void send(picked, page.current.signal).then(() => {
        running.current = false;
      });
    },
    dismiss: () => {
      letGo();
      setFailed(null);
    },
  };
}
