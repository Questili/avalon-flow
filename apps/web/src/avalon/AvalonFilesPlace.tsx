import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AvalonOrgId, type AvalonFileId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useAvalonRecordLink } from "./engine/avalonEngineHooks";
import { AvalonDocPage } from "./AvalonDocPage";
import { AvalonFilesPage } from "./AvalonFilesPage";
import { AvalonFileViewer } from "./AvalonFileViewer";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import {
  AVALON_FILES_PATH,
  avalonFilesOpen,
  avalonFilesSearchOf,
  type AvalonFilesOpen,
  type AvalonFilesSearch,
} from "./avalonPlaceSearch";
import { AvalonBackToChat } from "./AvalonBackToChat";
import { useAvalonChatOpensIn } from "./useAvalonChatOpensIn";
import { useAvalonWorkDirectory } from "./useAvalonWork";
import { useAvalonPageTitle } from "./avalonPageTitle";
import { AvalonPhoneBell } from "./AvalonPhoneBell";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** How many entries Files pushed over its folder, so the way back to it is that many back. */
    avalonDepth?: number;
    avalonHistoryPushed?: boolean;
    avalonDialogPushed?: boolean;
  }
}

/** Files: the folder, and the doc or file open over it, or beside it where there is room. */
export function AvalonFilesPlace(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly search: AvalonFilesSearch;
}) {
  const { environmentId, search } = props;
  const orgId = AvalonOrgId.make(props.orgId);
  const target = { environmentId, orgId };
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  const wide = useMediaQuery("lg");
  const beside = useAvalonChatOpensIn(target) === "side" && wide;
  const directory = useAvalonWorkDirectory(target, true);
  const recordLink = useAvalonRecordLink(target);
  const open = avalonFilesOpen(search);
  const title = m(AVALON_FILES.title);
  // The folder stays in the address under what opens over it.
  const kept: AvalonFilesSearch =
    search.view === "trash"
      ? { view: "trash" }
      : search.folder === undefined
        ? {}
        : { folder: search.folder };
  // Pushes count only over the folder, so going back that many always lands there; an address
  // reached any other way closes by navigating.
  const depth = location.state.avalonDepth ?? 0;

  const go = (next: AvalonFilesOpen | null, stack: boolean) => {
    const historyPushed = location.state.avalonHistoryPushed === true;
    const from = open !== null && "doc" in open ? open : null;
    const to = next !== null && "doc" in next ? next : null;
    const sameDoc = from !== null && to !== null && from.doc === to.doc;
    const opensHistory = sameDoc && to.history === true && from.history !== true;
    const closesHistory =
      sameDoc &&
      from.history === true &&
      to.history !== true &&
      to.version === from.version &&
      to.changes?.to === from.changes?.to &&
      to.changes?.from === from.changes?.from;
    if (closesHistory && historyPushed) return router.history.back();
    if (next === null && depth > 0) return router.history.go(-depth);
    // A row picked beside an open doc takes its spot; a doc opened from a doc stacks, so Back
    // retraces them. A doc's own versions never stack.
    const replace = open !== null && !opensHistory && (!stack || sameDoc);
    void navigate({
      to: AVALON_FILES_PATH,
      params: target,
      search: { ...avalonFilesSearchOf(next), ...kept },
      replace,
      state: {
        avalonDepth:
          next === null ? 0 : replace ? depth : depth > 0 || open === null ? depth + 1 : 0,
        avalonHistoryPushed: opensHistory || (historyPushed && sameDoc),
      },
    });
  };
  const goFolder = (folder: AvalonFileId | "trash" | null) =>
    void navigate({
      to: AVALON_FILES_PATH,
      params: target,
      search: folder === "trash" ? { view: "trash" } : folder === null ? {} : { folder },
      state: { avalonDepth: 0 },
    });
  const docLink = (doc: string, section: string | null) =>
    new URL(
      router.history.createHref(
        router.buildLocation({
          to: AVALON_FILES_PATH,
          params: target,
          search: { doc, ...(section === null ? {} : { section }) },
        }).href,
      ),
      window.location.href,
    ).toString();

  // A doc on a narrow window is the whole page, under its own header with its own way back.
  const docAlone = open !== null && "doc" in open && !beside;
  useAvalonPageTitle(docAlone ? null : title);
  return (
    <>
      {docAlone ? null : (
        <WorkspacePageHeader electron={hasDesktopWindowChrome}>
          <AvalonBackToChat>
            {open === null || beside ? null : (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Back to ${{ place: title }}`}
                onClick={() => go(null, false)}
              >
                <ArrowLeftIcon />
              </Button>
            )}
          </AvalonBackToChat>
          <WorkspaceBreadcrumb ariaLabel={title}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{title}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <div className="ms-auto flex shrink-0 items-center">
            <AvalonPhoneBell />
          </div>
        </WorkspacePageHeader>
      )}
      <div className="flex min-h-0 flex-1">
        {/* The folder stays mounted under what opens over it, so Back restores its scroll. */}
        <div
          className={
            open === null
              ? "flex min-h-0 min-w-0 flex-1 flex-col"
              : beside
                ? "flex min-h-0 w-96 shrink-0 flex-col border-e border-border"
                : "hidden"
          }
        >
          <AvalonFilesPage
            {...target}
            folderId={search.folder ?? null}
            trash={search.view === "trash"}
            onOpenFolder={goFolder}
            onOpenTrash={() => goFolder("trash")}
            onOpenDoc={(doc) => go({ doc }, false)}
            onOpenFile={(file) => go({ file }, false)}
            selected={open === null ? null : "doc" in open ? open.doc : open.file}
            hidden={open !== null && !beside}
          />
        </div>
        {open === null ? null : (
          <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
            {"file" in open ? (
              <AvalonFileViewer
                key={open.file}
                {...target}
                fileId={open.file}
                directory={directory}
                // The page's own header has the one Back.
                onBack={null}
                backLabel={gt`Back to ${{ place: title }}`}
                {...(beside ? { onClose: () => go(null, false) } : {})}
              />
            ) : (
              <AvalonDocPage
                key={open.doc}
                {...target}
                where={open}
                directory={directory}
                placeTitle={title}
                inPane={beside}
                onGo={(next) => go(next, true)}
                linkTo={(section) => docLink(open.doc, section)}
                onOpenRecord={(record) => void navigate(recordLink(record))}
              />
            )}
          </section>
        )}
      </div>
    </>
  );
}
