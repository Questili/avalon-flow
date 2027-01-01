import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_UPDATED_CONTINUE,
  AVALON_UPDATED_LINE,
  AVALON_UPDATED_RELOAD,
  avalonUpdatedAction,
} from "@t3tools/client-runtime/avalon/avalonUpdated";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { useAttachmentUploadStore } from "../lib/attachmentUploadQueue";
import { isChunkLoadError } from "../lib/chunkReloadGuard";
import { hasUnsentAvalonDraft } from "./avalonDraft";
import { AVALON_OPEN_DIALOG } from "./avalonFocus";
import { AvalonPageLine } from "./AvalonPageLine";
import { devBundle, pageBuild, reloadPage, serverBuildAtom } from "./avalonPageBuild";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

/** Marks a form whose contents a reload would lose. */
export const AVALON_UNSENT_ATTRIBUTE = "data-avalon-unsent";

const RELOADED_FOR_KEY = "t3code:avalon:reloaded-for";
const TEXT_INPUTS = new Set(["text", "search", "email", "url", "tel", "number", "password"]);

function readReloadedFor(): string | null {
  try {
    return window.sessionStorage.getItem(RELOADED_FOR_KEY);
  } catch {
    return null;
  }
}

function reloadFor(serverBuild: string) {
  try {
    window.sessionStorage.setItem(RELOADED_FOR_KEY, serverBuild);
  } catch {
    // Without storage the loop guard is off; the page still reloads once for this server.
  }
  reloadPage();
}

/** True while a reload would lose something: unsent text, an open dialog or sheet, an upload. */
function avalonPageIsBusy(): boolean {
  if (hasUnsentAvalonDraft()) return true;
  const uploads = Object.values(useAttachmentUploadStore.getState().uploadsByImageId);
  if (uploads.some((upload) => upload.status === "uploading")) return true;
  if (document.querySelector(`${AVALON_OPEN_DIALOG}, [${AVALON_UNSENT_ATTRIBUTE}]`)) return true;
  const focused = document.activeElement;
  for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "textarea, input",
  )) {
    if (field.readOnly || field.disabled || field.value.trim().length === 0) continue;
    if (field instanceof HTMLInputElement && !TEXT_INPUTS.has(field.type)) continue;
    // A prefilled settings field isn't someone's work until they are in it.
    if (field instanceof HTMLTextAreaElement || field === focused) return true;
  }
  return focused instanceof HTMLElement && focused.isContentEditable
    ? (focused.textContent ?? "").trim().length > 0
    : false;
}

/**
 * From now on, whether the person has gone on to something a reload would lose. What was already
 * open or kept doesn't count: an unsent draft elsewhere, or Settings, which is itself a dialog.
 */
export function avalonBusySince(): () => boolean {
  if (!avalonPageIsBusy()) return avalonPageIsBusy;
  const open = new Set(document.querySelectorAll(AVALON_OPEN_DIALOG));
  const focused = document.activeElement;
  return () => {
    if (!avalonPageIsBusy()) return false;
    if ([...document.querySelectorAll(AVALON_OPEN_DIALOG)].some((dialog) => !open.has(dialog)))
      return true;
    const now = document.activeElement;
    return (
      now !== focused &&
      now instanceof HTMLElement &&
      (now.isContentEditable || now.matches("textarea, input"))
    );
  };
}

/**
 * After a host update, a tab still running the old web build reloads onto the new one when
 * nothing would be lost; otherwise it says so here and reloads once it is hidden and idle.
 * `otherwise` is the page's lesser line, shown only while this one isn't, so lines never stack.
 */
export function AvalonUpdatedLine(props: { readonly otherwise?: ReactNode }) {
  const serverBuild = useAtomValue(serverBuildAtom);
  const [noticeFor, setNoticeFor] = useState<string | null>(null);
  const noticeShown = serverBuild !== undefined && noticeFor === serverBuild;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reloads the page and follows document visibility, both outside React.
  useEffect(() => {
    if (serverBuild === undefined) return;
    const decide = () => {
      const action = avalonUpdatedAction({
        dev: devBundle,
        pageBuild: pageBuild(),
        serverBuild,
        busy: avalonPageIsBusy(),
        hidden: document.visibilityState === "hidden",
        noticeShown,
        reloadedFor: readReloadedFor(),
      });
      if (action === "reload") reloadFor(serverBuild);
      else if (action === "notice") setNoticeFor(serverBuild);
    };
    decide();
    if (!noticeShown) return;
    document.addEventListener("visibilitychange", decide);
    return () => document.removeEventListener("visibilitychange", decide);
  }, [serverBuild, noticeShown]);

  if (!noticeShown) return props.otherwise ?? null;
  return (
    <AvalonPageLine>
      {AVALON_UPDATED_LINE}{" "}
      <Button size="xs" variant="link" onClick={() => reloadFor(serverBuild)}>
        {AVALON_UPDATED_RELOAD}
      </Button>
    </AvalonPageLine>
  );
}

/** Whether the app's error page gives way to `AvalonUpdatedPage`: the Avalon Flow web app's scripts failed to load. */
export const avalonShowsUpdatedPage = (error: unknown) =>
  AVALON_WEB_ONLY && isChunkLoadError(error);

/** A page whose code an update replaced, after the one automatic reload didn't bring it back. */
export function AvalonUpdatedPage() {
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={AVALON_UPDATED_CONTINUE.title}
        description={AVALON_UPDATED_CONTINUE.detail}
      />
      <div className="mt-5">
        <Button size="sm" onClick={reloadPage}>
          {AVALON_UPDATED_RELOAD}
        </Button>
      </div>
    </StandalonePage>
  );
}
