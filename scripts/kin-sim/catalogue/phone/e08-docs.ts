import type { CatalogueEntry } from "../../types.ts";
import { A, O, OL, LT, screen, loadFailedTable, missingLinkTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const DL = "features/chats/KinDocsList.tsx";
  const d = screen(out, "docs", "Docs", "Home → dock → Docs", A, DL);
  d("unavailable", "refused:not-allowed", 892, "kin.docs.list refused: KIN_DOCS.unavailable", {
    roles: LT,
  });
  d("offline", "offline", 894, "kin.docs.subscribe not loaded and offline: kinWorkOffline(docs)");
  d("loading", "loading", 896, "kin.docs.list loading");
  loadFailedTable(d, "list", 898, "kin.docs.list");
  d("no-match", "empty:no-match", 904, "search / filter matches nothing: KIN_DOCS.noMatch");
  d("none-mine", "empty:mine", 906, "Mine side empty while others have docs: KIN_DOCS.noneMine");
  d("none", "empty", 912, "no docs at all (or no archived docs): empty copy");
  d("none-scoped", "empty:scoped", 912, "teammate sees no docs: kinNothingShown(docs)", {
    roles: LT,
  });
  d("one", "one", 858, "one doc");
  d("many", "many", 858, "docs with labels, readers");
  d("huge", "huge", 858, "hundreds of docs, long titles");
  d("files-chip", "filter:files", 881, "Files chip: file rows under docs");
  d("pending-offline", "offline", 925, "docs still pending and offline (second list)");
  d("pending-loading", "loading", 928, "docs still pending");
  d("pending-failed", "failed:load", 931, "pending docs failed: notice");
  d(
    "deleted-notice",
    "banner:deleted",
    842,
    "a doc just deleted: KIN_DOCS.deletedNotice with Undo",
  );
  d("delete-problem", "failed:delete", 836, "kin.docs.delete fails");
  d("what-we-sell-failed", "failed:start-doc", 256, "kin.docs.startWhatWeSell fails: notice");
  d("file-allowed", "ready:file", 550, "kin.docs.file permitted: file action", { roles: OL });
  d("archived", "filter:archived", 914, "archived filter on");
  d("scope-note", "banner:scope", 523, "teammate: kinScopeNote(docs)", { roles: LT });
  const du = screen(out, "docs-under", "Docs under a client/project", "Client / Project", A, DL);
  du("many", "many", 1059, "docs filed under the record");

  const SH = screen(
    out,
    "search-hits",
    "Search hits (docs / tasks / search)",
    "Docs / Tasks search, Search sheet",
    A,
    DL,
  );
  loadFailedTable(SH, "search", 360, "kin.search");
  SH("searching", "loading", 362, "kin.search in flight");
  SH(
    "nothing",
    "empty:no-match",
    367,
    "kin.search answered nothing: kinSearchNothing(answered, scope)",
  );
  SH("hits", "many", 345, "hits grouped by kind");
  SH("notice", "banner:scope", 374, "partial / scoped search notice");

  const DS = "features/chats/KinDocScreen.tsx";
  const doc = screen(out, "doc", "Doc", "Docs → a doc (kin/:env/:org/docs/:doc)", A, DS);
  doc("bad-link", "refused:bad-link", 194, "route without a doc");
  doc("loading", "loading", 233, "kin.docs.get loading");
  doc("gone", "failed:not-found", 235, "KIN_DOCS.gone");
  doc(
    "private-now",
    "refused:private",
    237,
    "doc made private by someone: KIN_DOCS.privateNow(by)",
    { roles: LT },
  );
  doc("unavailable", "refused:not-allowed", 239, "KIN_DOCS.unavailable", { roles: LT });
  doc("failed", "failed:load", 241, "KIN_DOCS.failed + Retry");
  doc("read", "one", 692, "doc rendered (markdown)");
  doc("huge", "huge", 692, "very long doc with many sections");
  doc("editing", "editing", 624, "editing a section (kin.docs.editSection)");
  doc("edit-problem", "failed:save", 624, "editSection fails");
  doc("saved", "banner:saved", 885, "saved notice");
  doc("stale", "offline:stale", 880, '"Offline. Showing the last copy read."');
  doc("label-problem", "failed:label", 851, "kin.docs.label fails");
  doc("delete-problem", "failed:delete", 854, "kin.docs.delete fails");
  doc("restored", "banner:restored", 890, "restored notice");
  doc("restore-problem", "failed:restore", 882, "kin.docs.restore fails");
  doc("copied", "banner:copied", 887, "copied notice");
  doc(
    "old-version",
    "held:old-version",
    906,
    "viewing an old version: notice with Restore when permitted",
  );
  doc("restore-allowed", "ready:restore", 259, "kin.docs.restore permitted", { roles: OL });
  doc("render-allowed", "ready:render", 390, "kin.docs.render permitted: Make PDF", { roles: O });
  doc("file-allowed", "ready:file", 425, "kin.docs.file permitted", { roles: OL });
  doc("readers", "many:readers", 692, "readers row (kin.docs.readers)");

  const DV = "features/chats/KinDocVersionScreens.tsx";
  const ch = screen(out, "doc-changes", "Doc changes (sheet)", "Doc → Changes", A, DV);
  missingLinkTable(ch, "", 75, "doc");
  ch("first-version", "empty:first-version", 127, "doc has only its first version");
  ch("unavailable", "refused:not-allowed", 129, "KIN_DOCS.unavailable", { roles: LT });
  ch("gone-after-load", "failed:not-found", 130, "doc gone");
  ch("failed", "failed:load", 133, "kin.docs.diff fails");
  ch("loading", "loading", 147, "kin.docs.diff loading");
  ch("restore-problem", "failed:restore", 173, "restore fails");
  ch("same", "empty:same", 176, "versions identical: kinDocSameWords");
  ch("diff-loading", "loading", 178, "diff loading");
  ch("diff", "many", 202, "changes view with additions and removals", { reach: "Doc → Changes" });
  ch(
    "diff-identical",
    "empty:same",
    "features/chats/KinDocChangesView.tsx:204",
    "KinDocChangesView identical: KIN_DOCS.noChanges",
  );
  const hi = screen(out, "doc-history", "Doc history (sheet)", "Doc → History", A, DV);
  missingLinkTable(hi, "", 238, "doc");
  hi("restore-problem", "failed:restore", 289, "restore fails");
  hi("unavailable", "refused:not-allowed", 292, "unavailable", { roles: LT });
  hi("loading", "loading", 294, "kin.docs.history loading");
  hi("failed", "failed:load", 296, "kin.docs.history fails");
  hi("many", "many", 300, "versions listed");
  const se = screen(
    out,
    "search",
    "Search (sheet)",
    "Money / Docs → Search (kin/:env/:org/search)",
    A,
    DV,
  );
  missingLinkTable(se, "", 371, "search");
  se("hint", "empty:hint", 410, "nothing typed: kinSearchHint(scope)");
  se("hits", "many", 364, "search hits (KinSearchHits)");

  const DF = screen(
    out,
    "doc-file",
    "File a doc (sheet)",
    "Docs → File",
    OL,
    "features/chats/KinDocFileScreen.tsx",
  );
  DF("gone", "failed:not-found", 96, "doc gone");
  DF("loading", "loading", 111, "loading");
  DF("failed", "failed:load", 114, "KIN_DOCS.failed");
  DF("ready", "ready", 184, "client / project pickers");
  DF("not-allowed", "disabled", 128, "kin.docs.file not permitted");
  DF("problem", "failed:save", 169, "kin.docs.file fails: ErrorBanner");

  const NV = screen(
    out,
    "notes-versions",
    "Notes versions",
    "Task / Project notes",
    A,
    "features/chats/KinNotesVersions.tsx",
  );
  NV("many", "many", 13, "earlier versions");
  NV("restore-confirm", "dialog:confirm", 47, "Restore this version? confirm");

  const FS = "features/chats/KinFilesScreen.tsx";
  const f = screen(out, "files", "Files", "Docs → Files row (kin/:env/:org/files)", A, FS);
  f("entry", "one", 104, "Files entry row", { screen: "Files entry row" });
  f(
    "off",
    "refused:older-server",
    365,
    "kin.files.list unknown to the host (kinHostLacksCall): KIN_FILES.off",
  );
  f("offline", "offline", 367, "nothing listed and not connected");
  loadFailedTable(f, "list", 373, "kin.files.list");
  f("trash-failed", "failed:load", 373, "trash view failed: trashLoadFailed");
  f("loading", "loading", 379, "kin.files.list loading");
  f("searching", "loading", 382, "kin.files.search in flight");
  f("search-nothing", "empty:no-match", 385, "search found nothing / problem");
  f("trash-empty", "empty", 389, "empty trash");
  f("folder-empty", "empty", 395, "empty folder (can add / read only)");
  f("folder-empty-read-only", "empty:read-only", 395, "empty folder for someone who cannot add", {
    roles: LT,
  });
  f("many", "many", 133, "folders and files");
  f("huge", "huge", 133, "very deep / long folders");
  f("problem", "failed:action", 509, "a file action fails");
  f("busy", "pending:action", 519, "upload / move / trash in flight");
  f("trash-confirm", "dialog:confirm", 340, "empty trash / delete confirm");

  const FSh = "features/chats/KinFileSheets.tsx";
  const fn = screen(
    out,
    "file-name",
    "Rename / new folder (sheet)",
    "Files → Rename / New folder",
    A,
    FSh,
  );
  fn("ready", "ready", 106, "name field (kin.files.rename / makeFolder)");
  const fm = screen(out, "file-move", "Move file (sheet)", "Files → Move", A, FSh);
  fm("ready", "ready", 234, "folder picker");
  fm("wider", "dialog:confirm", 308, "moving widens who can see it: confirm");
  loadFailedTable(fm, "folders", 346, "kin.files.list");
  fm("loading", "loading", 353, "folders loading");
}
