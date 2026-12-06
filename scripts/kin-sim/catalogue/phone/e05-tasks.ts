import type { CatalogueEntry } from "../../types.ts";
import { A, O, LT, screen, loadFailedTable, gateTable } from "./states.ts";

const PLACES = [
  ["tasks", "Tasks", A],
  ["money", "Money", A],
  ["clients", "Clients", A],
  ["docs", "Docs", A],
] as const;

export default function (out: CatalogueEntry[]) {
  const WS = "features/chats/KinWorkScreen.tsx";
  for (const [place, name, roles] of PLACES) {
    const p = screen(
      out,
      `place.${place}`,
      `${name} tab (place frame)`,
      `Home → dock → ${name}`,
      roles,
      WS,
    );
    if (place === "clients" || place === "money")
      p(
        "section-off",
        "refused:section-off",
        314,
        `company turned the ${place} section off (kin.shell.set / companySettings): kinSectionOffNotice for everyone`,
      );
    if (place !== "tasks")
      p(
        "older-host",
        "refused:older-server",
        323,
        `kin.work.subscribe summary says the host has tasks only (older server): KIN_CLIENTS_OLDER_HOST`,
      );
    p(
      "refused",
      "refused:not-allowed",
      363,
      `kin.work.subscribe refused for this session: kinWorkOnlyOwner(${place})`,
      { roles: LT },
    );
    p(
      "offline",
      "offline",
      365,
      `kin.work.subscribe not loaded and link offline: kinWorkOffline(${place})`,
    );
    loadFailedTable(p, "live", 367, "kin.work.subscribe (cause null → reads as no answer)");
    p("loading", "loading", 369, "kin.work.subscribe first item not yet received");
    p(
      "loading-slow",
      "loading:slow",
      "features/chats/components/KinScreenState.tsx:202",
      "kin.work.subscribe unanswered ~10 s: slow line + Try again",
    );
  }
  const wsEntry = screen(
    out,
    "work-entry",
    "Work entry rows (on Chats)",
    "Home → Chats (no dock)",
    A,
    WS,
  );
  wsEntry("summary", "one", 199, "kin.work.summary answered: Work row with summary line");
  wsEntry(
    "out-of-dock",
    "many:out-of-dock",
    104,
    "places taken out of the phone's dock: one row per place",
  );
  wsEntry(
    "bad-link",
    "refused:bad-link",
    234,
    'KinWork route without environment/org: "This link doesn\'t open anything"',
    { screen: "Tasks page (KinWork route)" },
  );

  const T = "features/chats/KinTasksList.tsx";
  const t = screen(out, "tasks", "Tasks", "Home → dock → Tasks (or KinWork route)", A, T);
  t("offline", "offline", 526, "list empty and link offline: kinWorkOffline(tasks)");
  t("loading", "loading", 535, "kin.work.list first page not yet answered");
  loadFailedTable(t, "list", 538, "kin.work.list");
  t(
    "nothing",
    "empty",
    544,
    "kin.work.list returns nothing for the filter: kinWorkNothing (owner wording)",
  );
  t(
    "nothing-scoped",
    "empty:scoped",
    544,
    "teammate with nothing they can see: kinNothingShown(tasks) wording",
    { roles: LT },
  );
  t(
    "nothing-add",
    "empty:add",
    551,
    "nothing and kin.work.create permitted: New task button in the empty state",
  );
  t("one", "one", 653, "one task");
  t("many", "many", 653, "many tasks grouped by me (Needs you / Mine / Waiting)");
  t("huge", "huge", 653, "hundreds of tasks, long titles, paging with Show more");
  t("show-more", "paging:available", 567, "more pages: Show more");
  t("show-more-loading", "paging:loading", 567, "kin.work.list next page in flight");
  t("show-more-failed", "failed:paging", 566, "next page failed: button reads Try again");
  t("grouped-person", "many:grouped", 603, "grouped by person / project / deal: headings");
  t("grouped-chip", "filter:grouped", 486, "grouping chip shown when grouped");
  t("narrowed-chip", "filter:narrowed", 495, "narrowed to a party/project: chip with clear");
  t("scope-picker", "filter:scope", 476, "Mine / Everyone / a person scope picker");
  t("closed-view", "filter:closed", 276, "Open / Closed view chip set to Closed");
  t("filter-menu", "menu:filter", 411, "filter menu in the bar");
  t("search", "filter:search", 573, "search text typed: search hits with include-closed toggle");
  t("search-empty", "empty:no-match", 588, "search typed with no hits");
  t("all-clear", "empty:all-clear", 613, "nothing needs this person: all clear row");
  t("done-row", "many:done", 614, "recently done row");
  t(
    "fact",
    "row:fact",
    627,
    "deal facts from kin.pulse.read (owner level): fact rows linking records",
    { roles: O },
  );
  t(
    "stale",
    "offline:stale",
    452,
    "list shown from cache while kin.work.subscribe is stale / disconnected: KinWorkStaleNotice",
  );
  t("change-notice", "banner:changed", 514, "a change made from this list: notice line");
  t(
    "change-failed",
    "failed:action",
    514,
    "a change from this list fails (kin.work.update / confirm / nudge): danger notice",
  );
  t(
    "undo-toast",
    "toast:undo",
    "features/chats/components/KinTasksUndoToast.tsx:11",
    "a change with undo (done, moved): undo toast",
  );
  t("add", "ready:add", 166, "kin.work.create permitted: + in the bar");
  t("no-add", "refused:not-allowed", 166, "kin.work.create not permitted: no +", {
    roles: ["teammate"],
  });

  const R = "features/chats/components/KinWorkPieces.tsx";
  const r = screen(out, "tasks.row", "Tasks: task row", "Tasks", A, R);
  r("plain", "row:open", 442, "open task");
  r("tick", "row:tickable", 474, "task the viewer may tick (kin.work.tickStep / confirm)");
  r("no-tick", "row:read-only", 474, "task the viewer cannot act on");
  r("urgent", "row:urgent", 512, "urgent line (due soon / overdue)");
  r("lead-rest", "row:waits-for", 550, "waits-for line naming the lead");
  r("step-done", "row:done", 579, "step ticked: done state");
  r("step-busy", "pending:tick", 588, "tick in flight");
  r("step-failed", "failed:tick", 594, "tick failed: retry line");
  r("suggested", "row:suggested", 605, "suggested task (from an agent) with Accept / Dismiss");
  r("give", "row:give", 657, "a step to give to someone");
  r("private", "row:private", 259, "private task: private mark");
  r("all-clear", "empty:all-clear", 723, "KinTasksAllClear");

  const I = "features/chats/KinWorkItemScreen.tsx";
  const i = screen(
    out,
    "task",
    "Task (record page)",
    "Tasks → a task (kin/:env/:org/work/:task)",
    A,
    I,
  );
  i("bad-link", "refused:bad-link", 266, "route without a valid key: kinWorkGone(null)");
  gateTable(i, "", 288, LT, {
    refusedCause: "kin.work.get permission refused for this session: kinWorkOnlyOwner(tasks)",
  });
  i("loading", "loading", 389, "kin.work.get not yet answered");
  i(
    "gone",
    "failed:not-found",
    391,
    "kin.work.get not_found / not shared: kinWorkGone + Back to the place",
  );
  i("failed", "failed:load", 403, "kin.work.get fails otherwise: kinWorkItemFailed + Retry");
  for (const [k, n] of [
    ["task", "task"],
    ["milestone", "milestone"],
    ["invoice", "invoice"],
    ["quote", "quote"],
    ["expense", "expense"],
    ["receipt", "receipt"],
    ["credit-note", "credit note"],
    ["bank-transaction", "bank transaction"],
    ["date", "date"],
    ["goal", "goal"],
  ] as const)
    i(
      `kind-${k}`,
      "one",
      799,
      `kin.work.get for a ${n} key: record page with its own heading and chips`,
    );
  i("status-chips", "row:chips", 820, "record chips (state, private, money)");
  i("urgent", "row:urgent", 825, "urgent and not closed: urgent flag");
  i("closed", "card:done", 825, "task done/closed: closed chip, no urgent flag");
  i("watch-line", "row:watch", 853, "a watch on this record (kin.watches.look): KinWatchLine");
  i(
    "since-looked",
    "row:since-looked",
    854,
    "changes since this person last looked (kin.work.looked): line to history",
  );
  i("editing", "editing", 855, "Edit tapped: title / brief fields");
  i("edit-saving", "pending:save", 917, "kin.work.update in flight");
  i("edit-empty-title", "disabled", 918, "title cleared: Save disabled");
  i("next-step", "ready", 931, "KinNextStep: who holds it, due date");
  i("due-field", "ready:due", 951, "due date opens the day field (reword)");
  i("notice", "banner:changed", 986, "a change on this record: KinWorkNoticeLine");
  i("notice-failed", "failed:action", 1640, "a change fails: danger notice");
  i("steps", "many:steps", 993, "task with steps: KinTaskSteps with ticks");
  i("more-fold", "fold:closed", 1009, "More fold (people, place, client, milestone, audience)");
  i("with-row", "row:with", 1012, "task worked with someone: with row");
  i("milestone-tasks-empty", "empty", 1134, "milestone with no tasks");
  i("milestone-tasks", "many", 1133, "milestone with tasks");
  i("brief", "one:brief", 1152, "task with a brief and who wrote it");
  i("notes-versions", "many:versions", 1190, "notes with earlier versions: restore");
  i("activity", "many:activity", 1204, "KinActivity: comments and history");
  i("activity-empty", "empty", 1518, "no activity yet");
  i("activity-earlier", "paging:available", 1512, "older comments: Earlier (kin.work.comments)");
  i("comment-files", "attachment:file", 1580, "comment with files");
  i("before-after", "row:change", 1603, "history entry with before/after");
  i("linked", "many:linked", 1722, "linked records section");
  i(
    "linked-unlisted",
    "many:unlisted",
    1738,
    "linked records the viewer cannot see: unlisted footer",
  );
  i("history", "many:history", 1859, "record history");
  i("menu-hand-back", "menu:hand-back", 698, "task given to this person: Hand back in the menu", {
    roles: LT,
  });
  i("menu-give", "menu:give", 317, "kin.work.assign permitted: Give to someone");
  i("read-only", "refused:read-only", 318, "kin.work.update not permitted: no edit controls", {
    roles: ["teammate"],
  });
  i("section-off-line", "banner:section-off", 510, "record's section turned off: off line");
  i(
    "action-failed",
    "failed:action",
    434,
    "kin.work.* action fails: Dialog.alert with kinFailureText",
  );
  i("confirm-delete-comment", "dialog:confirm", 469, "remove comment / link: confirm");
  i("confirm-close", "dialog:confirm", 749, "closing with open items: confirm");
  i("pin-sheet", "sheet:pin-to-chat", 1230, "Pin to chat sheet");
  i("note-composer", "ready", 776, "comment composer at the foot (kin.work.comment permitted)");
  i("no-comment", "refused:not-allowed", 319, "kin.work.comment not permitted: no composer");

  const NC = screen(
    out,
    "task.note",
    "Task: note composer",
    "Task → foot",
    A,
    "features/chats/components/KinTaskNoteComposer.tsx",
  );
  NC("empty", "empty", 252, "nothing typed: send disabled");
  NC("sending", "pending:send", 227, "kin.work.comment in flight");
  NC("upload-failed", "failed:upload", 139, "attachment upload fails");
  NC("send-failed", "failed:send", 177, "kin.work.comment fails");
  NC("attachments", "attachment:draft", 173, "note with attachments");

  const PS = screen(
    out,
    "pin-to-chat",
    "Pin to chat (sheet)",
    "Task → menu → Pin to chat",
    A,
    "features/chats/components/KinPinToChatSheet.tsx",
  );
  PS("loading", "loading", 81, "chats not yet loaded");
  PS("empty", "empty", 86, "no chats to pin to");
  PS("many", "many", 95, "chats listed");
  PS("pinning", "pending:pin", 103, "kin.chat.pin in flight on one chat");
  PS("failed", "failed:pin", 76, "kin.chat.pin fails: ErrorBanner");

  const N = "features/chats/KinWorkNewScreen.tsx";
  const n = screen(out, "task-new", "New task (sheet)", "Tasks → +", A, N);
  n("bad-link", "refused:bad-link", 109, "route without environment/org");
  gateTable(n, "", 109, ["teammate"]);
  n("empty", "empty", 286, "nothing typed: Save disabled");
  n("ready", "ready", 286, "title typed");
  n("people", "many", 593, "people picker rows, invited rows disabled, full list");
  n("people-full", "disabled", 593, "group full: unpicked rows disabled");
  n("saving", "pending:save", 569, "kin.work.create (+ kin.work.assign) in flight");
  n("problem", "failed:save", 521, "kin.work.create / assign fails: ErrorBanner");
  n(
    "discard",
    "dialog:confirm",
    "features/chats/components/KinWorkPieces.tsx:84",
    "close with typed text: ask before discard",
  );

  const AS = "features/chats/KinWorkAssignScreen.tsx";
  const as = screen(out, "task-assign", "Give a task (sheet)", "Task → Give", A, AS);
  as("bad-link", "refused:bad-link", 76, "route without a task key");
  gateTable(as, "", 144, ["teammate"]);
  as("loading", "loading", 179, "kin.work.get / people not yet answered");
  as("gone", "failed:not-found", 182, "task gone");
  as("failed", "failed:load", 184, "read failed");
  as("pick", "ready", 315, "people to give to");
  as("none-picked", "disabled", 315, "nothing picked: Give disabled");
  as("saving", "pending:save", 315, "kin.work.assign in flight");
  as("problem", "failed:save", 221, "kin.work.assign fails: ErrorBanner");
  as("handover-gate", "loading:gate", 244, "hand over several tasks: second gate");
  as("handover-problem", "failed:save", 320, "kin.work.handOver fails");

  const HB = screen(
    out,
    "task-hand-back",
    "Hand back (sheet)",
    "Task → menu → Hand back",
    LT,
    "features/chats/KinWorkHandBackScreen.tsx",
  );
  HB("bad-link", "refused:bad-link", 76, "route without a task");
  HB("ready", "ready", 109, "reason field and Hand back");
  HB("pending", "pending:save", 109, "kin.work.handBack in flight");
  HB("failed", "failed:save", 84, "kin.work.handBack fails: KIN_WORK_HAND_BACK.failed");
}
