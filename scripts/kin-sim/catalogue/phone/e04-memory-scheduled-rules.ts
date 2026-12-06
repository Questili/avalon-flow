import type { CatalogueEntry } from "../../types.ts";
import { A, O, screen, loadFailedTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const M = "features/chats/KinMemoryScreen.tsx";
  const m = screen(
    out,
    "memory",
    "Memory",
    "Home → Chats → Memory row, or Settings (kin/:env/:org/memory)",
    O,
    M,
  );
  m(
    "entry-hidden",
    "refused:not-allowed",
    94,
    "kin.memory.setVisibility not permitted, or kin.memory.list failed with nothing cached: entry row hidden",
    { screen: "Memory entry row", roles: ["lead", "teammate"] },
  );
  m("entry-row", "one", 104, "Memory entry row with count", { screen: "Memory entry row" });
  m("bad-link", "refused:bad-link", 138, "route params missing environment/org");
  m("loading", "loading", 245, "kin.memory.list not yet answered");
  loadFailedTable(m, "list", 233, "kin.memory.list");
  m("empty", "empty", 249, "kin.memory.list returns nothing: KIN_MEMORY_EMPTY");
  m(
    "empty-team-switch",
    "empty:team-switch",
    287,
    "empty memory, team memory switch shown above the empty state",
  );
  m(
    "empty-forgotten",
    "empty:forgotten",
    292,
    "empty memory with recently forgotten items: KinMemoryForgotten restore list",
  );
  m(
    "search-no-match",
    "empty:no-match",
    251,
    'search typed with no matching item: "Try another word."',
  );
  m(
    "searchable",
    "many:searchable",
    266,
    "enough items to search: search field floats at the foot",
  );
  m("sections", "many", 333, "items grouped in sections (kept / suggested / team)");
  m("huge", "huge", 333, "hundreds of memory items with long titles and quotes");
  m(
    "suggested-confirm-all",
    "card:pending",
    336,
    "a suggested section: Confirm all (kin.memory.confirmSuggestions)",
  );
  m("item-private", "row:private", 487, "item visible to the owner only: Share with team action");
  m("item-team", "row:team", 487, "item shared with the team: Make private action");
  m(
    "item-busy",
    "pending:action",
    491,
    "an item action in flight (setVisibility / confirm / forget): disabled",
  );
  m("forget-confirm", "dialog:confirm", 503, "Forget: KIN_MEMORY_FORGET confirm naming the item");
  m("item-origin-quote", "row:origin", 579, "item with an origin quote: quoted line");
  m("item-origin-opens", "row:origin-link", 550, "item origin that opens a chat message");
  m("problem", "failed:action", 289, "kin.memory.* action fails: ErrorBanner with the problem");
  m("team-switch", "ready", 219, "kin.memory.setTeamMemory switch");
  m("team-switch-disabled", "disabled", 219, "team memory not permitted or busy: switch disabled");
  m(
    "forgotten-restore",
    "many:forgotten",
    394,
    "recently forgotten list with Restore (kin.memory.restore)",
  );
  m(
    "forgotten-restore-failed",
    "failed:restore",
    394,
    "kin.memory.restore fails: ErrorBanner in the forgotten list",
  );
  m("forgotten-restoring", "pending:restore", 405, "restore in flight");

  const S = "features/chats/KinScheduledScreen.tsx";
  const s = screen(
    out,
    "scheduled",
    "Scheduled",
    "Home → Chats → Scheduled row (kin/:env/:org/scheduled)",
    A,
    S,
  );
  s("entry-row", "one", 88, "kin.scheduled.list permitted: Scheduled entry on Chats", {
    screen: "Scheduled entry row",
  });
  s("bad-link", "refused:bad-link", 129, "route params missing");
  s(
    "reconnecting",
    "reconnecting",
    208,
    'host link offline: "Reconnecting" empty state instead of rows (no stale Pause/Resume)',
  );
  s("loading", "loading", 226, "kin.scheduled.list not yet answered");
  s(
    "older-server",
    "refused:older-server",
    216,
    "kin.scheduled.list unknown to the host (kinHostLacksCall): KIN_SCHEDULED.older",
  );
  loadFailedTable(s, "list", 223, "kin.scheduled.list");
  s(
    "empty",
    "empty",
    229,
    "kin.scheduled.list returns no items: kinScheduledEmpty(scope) (owner vs scoped wording)",
  );
  s("upcoming", "many", 244, "upcoming scheduled items");
  s("finished", "many:finished", 245, "finished items section");
  s("huge", "huge", 244, "many scheduled items with long titles");

  const si = screen(out, "scheduled-item", "Scheduled item", "Scheduled → an item", A, S);
  si("bad-link", "refused:bad-link", 323, "route params missing");
  si("offline", "offline", 373, "host link offline");
  loadFailedTable(si, "item", 383, "kin.scheduled.get");
  si("loading", "loading", 388, "kin.scheduled.get not yet answered");
  si("active", "ready", 498, "active item: Run now / Pause / Delete");
  si("paused", "held:paused", 506, "paused item: Resume");
  si(
    "busy",
    "pending:action",
    498,
    "kin.scheduled.runNow / pause / resume / delete in flight: buttons disabled",
  );
  si("delete-confirm", "dialog:confirm", 418, "Delete: confirm");
  si("problem", "failed:action", 530, "a scheduled action fails: danger notice with dismiss");
  si("runs-empty", "empty", 557, "item with no runs yet");
  si("runs-many", "many", 557, "item with past runs");

  const R = "features/chats/KinRulesScreen.tsx";
  const r = screen(
    out,
    "rules",
    "Standing rules",
    "Settings → Standing rules (kin/:env/:org/rules)",
    O,
    R,
  );
  r(
    "row-hidden",
    "refused:not-allowed",
    74,
    "kin.memory.saveRules not permitted: Settings row hidden",
    { screen: "Standing rules row", roles: ["lead", "teammate"] },
  );
  r("bad-link", "refused:bad-link", 94, "route params missing");
  r("owner-only", "refused:owner-only", 188, "viewer not owner level: KIN_RULES_COPY.ownerOnly", {
    roles: ["lead", "teammate"],
  });
  r("loading", "loading", 201, "kin.memory.readRules not yet answered");
  r(
    "load-failed-retry",
    "failed:no-answer",
    477,
    "kin.memory.readRules fails without answer / busy: loadFailed + Retry",
  );
  r(
    "load-failed-device",
    "refused:device",
    480,
    "kin.memory.readRules refused for this device: This phone link",
  );
  r(
    "load-failed-other",
    "failed:load",
    474,
    "kin.memory.readRules fails with host reason: no Retry",
  );
  r("empty", "empty", 207, "no rules yet: KIN_RULES_COPY.empty");
  r("written", "one", 207, "rules text present: purpose line");
  r("replacing", "banner:replacing", 210, "replacing rules from an agent's suggestion: notice");
  r(
    "problem",
    "failed:save",
    213,
    "kin.memory.saveRules fails: notice, with This phone action when refused on device",
  );
  r(
    "stale",
    "failed:conflict",
    502,
    "kin.memory.saveRules conflict (changed by someone else): stale notice with current text, Copy, Discard",
  );
  r("stale-empty-current", "failed:conflict", 512, "stale with the current rules now empty");
  r("too-large", "failed:too-large", 235, "rules longer than the limit: danger line");
  r("status", "pending:save", 237, "saving / saved status line");
  r("facts", "many", 239, "facts section listed");
  r("examples", "many:examples", 373, "examples to add");
  r("saving", "pending:save", 304, "save in flight: fields disabled");
  r("discard", "dialog:confirm", 531, "discard stale edit confirm");
  r("save-confirm", "dialog:confirm", 143, "saving asks first (ask.title / ask.detail)");
}
