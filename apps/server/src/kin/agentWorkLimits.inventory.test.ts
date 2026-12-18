// oxlint-disable-next-line effecttsgo/node-builtin-import -- this test audits declarations on disk.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

const root = new URL("./", import.meta.url);
const declaration = /(?:^|[;\n])[ \t]*(?:export )?(?:const|let) ([A-Z][A-Z0-9_]*)[^\S\r\n]*[=:]/g;
const limitName =
  /(?:^|_)(?:MAX|LIMITS?|CAPS?|BUDGET|COOLDOWN|ATTEMPTS|TRIES|DEADLINE|DAILY)(?:_|$)|_PER_[A-Z]+$|_(?:HOURLY|AT_ONCE|SHARE)$|^(?:STALE_MS|GIVE_UP_MS|CATCH_UP_MS|TRIAGE_REPLIES)$/;

// Each non-switch declaration is grandfathered by name and path, not by directory.
// See the inventory for the safety, protocol, ownership and undecided boundaries.
const exceptions: Readonly<Record<string, string>> = {
  "arrivals/ArrivalFeed.ts": "BACK_OFF_MAX_MS",
  "arrivals/ArrivalStore.ts": "PARKED_PER_READ",
  "arrivals/mailGapCatchUp.ts": "SENDER_FAILURE_LIMIT",
  // A pulse event's outside list holds 200 lines (contract); the rest is counted, not dropped.
  // OWN_OWED_MAX bounds the mail ids an own-mail cursor keeps to retry: bookkeeping, not agent work.
  "arrivals/mailDigest.ts": "OUTSIDE_PER_EVENT OWN_OWED_MAX",
  // The unauthenticated recovery redeem: a wire cap on a 34-character code, not agent work.
  "auth/recoveryHttp.ts": "MAX_BODY_BYTES",
  "blocks/KinBlocks.ts": "ATTEMPTS",
  "chat/attachmentTile.ts": "MAX_BYTES",
  // Ephemeral typing fan-out per chat: a wire throttle, not agent work.
  "chat/typing.ts": "TYPING_CHAT_MAX_PER_SEC",
  "chat/inboxResume.ts": "MAX_CHECKPOINTS MAX_ROWS MAX_CHANGES",
  "connections/ConnectionsService.ts": "CALENDAR_READ_LIMIT",
  "connections/GitHubLogin.ts": "SIGN_IN_LIMIT MAX_OUTPUT",
  "connections/Google.ts": "UPLOAD_MAX",
  // SERIES_INSTANCE_MAX_PAGES bounds vendor /instances pagination on infinite series (fails closed to Confirm).
  "connections/MailProvider.ts": "SERIES_INSTANCE_MAX_PAGES",
  // A scanned PDF's pages drawn in one read; the turn's allowance is the chat upload one.
  "connections/mailAttachmentRead.ts": "PAGES_PER_READ",
  "connections/ghTool.ts": "MAX_DOWNLOAD_BYTES",
  "connections/limits.ts": "CONNECTION_LIMITS",
  // How often Kin itself tries a failed read again; the agent may always call again.
  "connections/outsideFailure.ts": "READ_TRIES",
  "dreaming/edits.ts": "EDIT_SIDE_MAX COMPARED_MAX CHANGED_PER_EDIT CHANGED_PART_MAX",
  "dreaming/retryWindow.ts": "DREAM_DRAIN_LIMIT",
  // The server's own bookkeeping of fenced launches it answers for, not agent work.
  "fence/AgentFence.ts": "MAX_TRACKED_LAUNCHES",
  "fence/safeGit.ts": "MAX_CACHED_REPOSITORIES SETTLED_MS MAX_INCLUDED_FILES",
  "files/agentReads.ts": "LIMIT",
  "files/core.ts": "SAVE_MAX_BYTES",
  "files/names.ts": "MAX_DEPTH MAX_CHAIN",
  // How much one turn's sandbox copies out: a host disk and memory bound, not agent work.
  "files/sandboxEntries.ts": "SANDBOX_MAX_FILES SANDBOX_MAX_BYTES",
  "files/zipParts.ts": "ZIP_CAPS",
  "gendocs/brand.ts": "LOGO_CAPS",
  "gendocs/compute.ts": "COMPUTE_BUDGET",
  "gendocs/numbering.ts": "MAX_NUMBER_LENGTH",
  "gendocs/recipe.ts": "MAX_TEXT MAX_ROWS",
  "gendocs/references.ts": "REFERENCE_CAPS",
  "gendocs/render.ts": "RENDER_LIMITS",
  "gendocs/returnPath.ts": "RETURN_CAPS",
  "gendocs/svgCheck.ts": "MAX_ELEMENTS MAX_DEPTH",
  "gendocs/tables.ts": "TABLE_BUDGET",
  "gendocs/toolchain.ts": "MAX_FONT_BYTES MAX_DOWNLOAD_BYTES MAX_UNPACKED_BYTES MAX_MEMBERS",
  "gendocs/workspace.ts": "MAX_RECIPE_BYTES MAX_RECIPE_MD_BYTES MAX_RECIPES MAX_RECIPE_FILES",
  // PER_THREAD_HOURLY and TRIAGE_REPLIES: loop guards on public threads, someone else's space; always on.
  // REPOS_*, EVENTS_*, CHECKS_*, and COMMENTS_*: REST page caps and page sizes to stay under KinGitHubLogin's 512 KB output cap.
  "github/GitHubWatch.ts":
    "THREADS_PER_LOOK DIFF_CAP PER_THREAD_HOURLY REPOS_MAX REPOS_PER_PAGE REPOS_FALLBACK_PER_PAGE EVENTS_MAX EVENTS_PER_PAGE EVENTS_FALLBACK_PER_PAGE CHECKS_MAX CHECKS_PER_PAGE CHECKS_FALLBACK_PER_PAGE COMMENTS_MAX COMMENTS_PER_PAGE COMMENTS_FALLBACK_PER_PAGE",
  "github/KinGitHubApp.ts": "COMMAND_CAP READ_LIMIT",
  "github/appSetup.ts": "NAME_MAX",
  "github/askedFor.ts": "TITLE_MAX",
  "github/fakeGitHub.ts": "PLAN_LIMIT",
  "github/githubTriggers.ts": "TEXT_CAP TRIAGE_REPLIES",
  "github/headChecks.ts": "NAME_MAX",
  "github/hookHttp.ts": "HOOK_MAX_BODY_BYTES NUMBERS_MAX",
  "github/repoRead.ts": "META_LIMIT CONTENTS_LIMIT",
  "handler/stale.ts": "GIVE_UP_MS",
  "host/troubleCauses.ts": "MAX_DETAIL",
  "lead/KinEventQueue.ts": "RUN_ATTEMPTS",
  "lead/LeadDelivery.ts": "CARD_TAP_DEADLINE_MS DELIVERY_DEADLINE_MS EXCERPT_MAX",
  "lead/LeadPrompt.ts":
    "SESSION_CHANGES_CAP RECENT_BODY_LIMIT BUDGET_LOW_PERCENT FEEDBACK_LIMIT INDEX_MAX_LINES ATTACHED_NAME_LIMIT",
  "lead/OutsideContent.ts": "READS_MAX PART_MAX PAGE_CONTINUES_PER_TURN",
  "lead/RoutineContent.ts": "GITHUB_BUDGET OUTCOMES_CAP",
  "lead/characters.ts": "LINE_CAP",
  "lead/dayRecord.ts": "LIST_CAP",
  "lead/declinedSection.ts": "DECLINED_CAP",
  // An added agent's catch-up: a fixed prompt-size ceiling and its shape.
  "lead/groupDigest.ts": "GROUP_DIGEST_MAX_BYTES LINE_CHAR_MAX RECENT_SAMPLE_MAX",
  // The helper count is in kin_helpers' schema and description; findings are a fixed reply size.
  "lead/helperBatch.ts": "HELPER_LIMIT FINDINGS_MAX",
  "lead/providerPlanWindows.ts": "MAX_AGE",
  // The daily-turn notice's id prefix and text; the cap itself is DEFAULT_TEAMMATE_DAILY_TURNS.
  "lead/queueForMessage.ts": "LIMIT_ID LIMIT_NOTICE",
  "lead/routeCard.ts": "LABEL_MAX",
  "lead/routines.ts": "ROUTINE_MAX_LINES LINE_MAX TEXT_MAX",
  "lead/runSilence.ts": "MAX_RUN_MS MAX_RUN_STEERS",
  "lead/seat.ts": "PEOPLE_CAP LISTED_CAP",
  "lead/sessionCarry.ts": "FORK_MAX_CONTEXT_TOKENS FINGERPRINT_ROWS_LIMIT SESSION_HISTORY_LIMIT",
  "lead/sessionChanges.ts": "CHANGE_ROWS_LIMIT OVERFLOW_GROUPS_LIMIT CHAT_CURSOR_LIMIT",
  "lead/startedSection.ts": "TASKS_CAP HANDOFFS_CAP ASSIGNED_CAP",
  "lead/toolCatalog.ts": "SUMMARY_MAX_CHARS",
  "lead/turn/shellOutsideRead.ts": "MAX_NESTED_SHELLS",
  "mcp/KinToolGate.ts": "TASK_LIMIT_REFUSAL",
  // Server-survival bounds on outside media fetching and caching, a per-viewer queue (never a
  // refusal) and the disk budget; not agent work.
  "media/KinOutsideMedia.ts":
    "OUTSIDE_MEDIA_MAX_REDIRECTS OUTSIDE_MEDIA_CACHE_MAX_BYTES OUTSIDE_MEDIA_STREAM_MAX_BYTES SNIFF_CACHE_MAX OUTSIDE_MEDIA_FETCHES_PER_VIEWER OUTSIDE_MEDIA_CACHE_BUDGET",
  // In-memory LRU bounds for commit history, head snapshots, and undo records; not agent work.
  "memory/Memory.ts": "COMMIT_LOG_CAP SNAPSHOT_HEAD_CAP",
  "memory/MemoryWriter.ts": "UNDO_RECORDS_CAP",
  "memory/MemoryChanges.ts": "PREVIEW_MAX",
  "memory/decisions.ts": "TITLE_MAX",
  // Read sizes for one ledger call, how far a number series steps over hand-given numbers, and
  // the longest digit suffix a series reads as an exact number.
  "money/MoneyLedger.ts":
    "MONEY_LIST_LIMIT MONEY_PAYMENTS_LIMIT MONEY_SUMMARY_LIMIT NUMBER_ATTEMPTS MAX_SUFFIX_DIGITS",
  "numbers/words.ts": "SHARED_LIMIT",
  "open/KinOpen.ts": "ROW_CAP FACT_CAP",
  "people/leaver.ts": "LABEL_MAX",
  "persistence/migrations/K210_PartnerReimbursements.ts": "MAX_FIELDS",
  "pictures/KinPictures.ts": "MAX_PROMPT MAX_SIDE",
  "pictures/OpenAiImages.ts": "MAX_RESPONSE_BYTES",
  "pictures/renderer.ts": "PICTURE_LIMITS",
  "pulse/KinPulse.ts": "READ_CAP",
  "pulse/checkIn.ts": "OUTSIDE_CAP CONVERSATION_HOLD_CAP_MS",
  "pulse/clientHistory.ts": "CAP",
  "pulse/factCards.ts": "QUESTION_MAX ACTION_LINE_MAX",
  "pulse/headStart.ts": "SAID_CAP",
  "pulse/nowState.ts": "CONNECTION_LIMIT",
  "pulse/people.ts": "SCREEN_CAP",
  "pulse/prompt.ts": "SECTION_CAP CHECK_IN_CAP",
  "pulse/senses/bank.ts": "CONSEQUENCE_MAX",
  "pulse/senses/capped.ts": "SENSE_CAP",
  "pulse/told.ts": "MAX_FAILED_ATTEMPTS",
  "pulse/weekly.ts": "CAP",
  "push/KinPushSender.ts": "KIN_APNS_PAYLOAD_MAX KIN_FCM_DATA_MAX WITHDRAW_PAYLOAD_MAX",
  "push/retryPush.ts": "PUSH_RETRY_AFTER_MAX",
  "push/turnAsks.ts": "MAX_TURNS",
  "questions/openQuestions.ts": "TELL_PER_PASS",
  "recommend/KinRecommend.ts": "LIST_CAP",
  "recommend/card.ts": "LABEL_MAX DAILY_LIMIT_LABEL",
  "recommend/rules.ts": "DAILY_LIMIT LIMIT_DAYS LIMIT_WINDOW_DAYS",
  "reply/KinReplyBridge.ts": "LINE_MAX",
  "reply/classify.ts": "NOTE_MAX_CHARS LABEL_MAX_CHARS",
  // Per-call batch size safety bounds; not discretionary agent work caps.
  "runtime/NotificationPolicy.ts": "MAX_COALESCE_ITEMS",
  "runtime/TriggerPipeline.ts": "MAX_BATCH_SIZE",
  // Streaming HTML parser guard for unclosed tags; safety bound, not agent work.
  "sales/pageText.ts": "MAX_TAG_BUFFER",
  "sales/read.ts": "PLAIN_ADDRESS_MAX",
  "sales/webPage.ts": "REDIRECTS_MAX TITLE_MAX MAX_SKIP_WIRE_BYTES",
  "tasksKey/chat.ts": "KEY_TEAM_MESSAGE_MAX_LENGTH",
  "tasksKey/tasks.ts": "LIST_CAP",
  "textLimits.ts": "MAIL_BODY_MAX NOTES_MAX",
  "triggers/githubReaders.ts": "ITEMS_PER_QUERY",
  "triggers/nativeTap.ts": "HANDOFF_LIMIT_MS",
  "watches/kinds/taskOut.ts": "FIND_CAP",
  "watches/kinds/turnFailed.ts": "FIND_CAP",
  "widgets/cardActions.ts": "LABEL_MAX",
  // How many reasons one answer carries and how far back it reads: answer size, not work.
  "why/agentRead.ts": "WHY_READ_CAP WHY_SEARCH_CAP MAX_HOURS",
  "work/KinImport.ts": "MAX_ROWS MAX_LINE_CHARS MAX_FILE_BYTES MAX_LISTED",
  "work/KinRecords.ts": "MOVE_ROWS_CAP",
  "work/billCutterProtocol.ts": "MAX_BILL_BOXES TILE_MAX_PIXELS",
  "work/billMail/billCatchUp.ts": "CATCH_UP_MAIL_LIMIT MAX_SAVED_SEARCHES",
  "work/billMail/billMailReads.ts": "MAX_DUE MAX_PDFS",
  "work/crm.ts": "SUMMARY_CAP",
  "work/deals.ts": "CONCERN_LABEL_MAX KIN_DEAL_CONCERNS_CAP PIPELINE_MINE_CAP",
  "work/docBody.ts": "DOC_BODY_MAX",
  // Payment cards outside text may ask for in one turn: a guard against flooding the owner.
  "work/leadMoney.ts": "OUTSIDE_CARDS_PER_TURN",
  "work/draftOpening.ts": "DRAFT_TEXT_MAX OPENING_MAX",
  "work/importUndo.ts": "MAX_LISTED",
  "work/leadStatements.ts": "CHAT_LIMIT",
  "work/moneyAnswers.ts": "REPEATS_PER_ENTRY",
  "work/moneyViews.ts": "DATES_CAP SUGGESTED_CAP",
  "work/offerings.ts": "INDEX_MAX",
  // What one owed-expense or repayment card shows: the vendor kept, its rows and their tables.
  "work/owedExpense.ts": "VENDOR_MAX REPAY_MAX ROWS_PER_TABLE",
  "work/ownerWork.ts": "KIN_TASK_HISTORY_READ_MAX",
  "work/playbooks.ts": "INDEX_MAX LINE_MAX",
  "work/referenceRates.ts": "MAX_BYTES",
  "work/statements/bankAlertMailReading.ts": "MAX_TEXT",
  "work/statements/passwordBudget.ts": "TRIES",
  "work/statements/repaidCard.ts": "LABEL_MAX NARRATION_MAX LINE_MAX",
  "work/statements/statementFiles.ts": "STATEMENT_CAPS POINTS_PER_CHARACTER",
  "work/statements/statementProof.ts": "MAX_PROBLEMS",
  "work/statements/statementReader.ts": "READER_LIMITS",
  "work/statements/statementReading.ts": "MAX_ROWS",
  "work/statements/statementTable.ts": "LINE_CAPS",
  "work/unconfirmedFacts.ts": "SHOWN_MAX",
  "work/workPrompt.ts": "CHANGED_CAP",
  "shell/listSections.ts": "PEOPLE_PER_STATEMENT",
  // Screen layout: one primary add and three more, not a cap on agent calls or changes.
  "spaces/layoutQuality.ts": "MAX_COMMANDS_PER_PAGE",
  "spaces/KinSpaces.ts": "CACHE_MAX_VIEWERS CACHE_MAX_QUERIES",
  // Hard parser, deterministic execution and field bounds; no model calls or discretionary agent activity.
  "spaces/programs/model.ts": "PROCESS_LIMITS",
  "spaces/programs/validate.ts":
    "MAX_BYTES MAX_STEPS MAX_STEP_DEPTH MAX_FOR_EACH_DEPTH MAX_FOR_EACH_ITEMS MAX_TERM_DEPTH MAX_CALC_VALUES MAX_ROUTINES MAX_ROUTINE_DEPTH MAX_EXPANDED_STEPS MAX_TRANSITIONS MAX_FIGURES MAX_ENTRY_FIELDS MAX_STRING_LENGTH MAX_NAME_LENGTH MAX_MINUTES MAX_NODES",
  // TEAMMATE_TASKS_PER_DAY guards teammates from one workflow's flood; past it the maker gets the task.
  "spaces/programs/work.ts": "TITLE_MAX NOTES_MAX TEAMMATE_TASKS_PER_DAY",
  // Read sizes for one memory call: bounded queries and a prompt-size ceiling, not agent work.
  "storage/ScopedMemoryStore.ts":
    "MEMORY_LIST_LIMIT MEMORY_INDEX_LIMIT MEMORY_HISTORY_LIMIT MEMORY_SNAPSHOT_MAX_CHARS",
  "work/workStream.ts": "REPLAY_LIMIT",
  // ZIP32 byte offsets and central directory counts, not an agent allowance.
  "work/exportSize.ts": "MAX_BYTES MAX_ITEMS",
  "work/zipStream.ts": "LIMIT",
};

const wired = [
  ["arrivals/ruleDraft.ts", "DEFAULT_MAIL_RULE_CAP", "arrivals/ruleLimit.ts"],
  ["dreaming/DreamRunner.ts", "DREAM_RUNS_ON_A_SPENT_BUDGET", "lead/KinBudget.ts"],
  ["floor/FloorManager.ts", "FLOOR_MAX_AGENT_TURNS", "floor/KinFloor.ts"],
  ["floor/KinFloor.ts", "NOTICE_LIMIT", "floor/KinFloor.ts"],
  ["pulse/checkInCatchUp.ts", "CATCH_UP_MS", "pulse/checkInCatchUp.ts"],
  ["pulse/outside.ts", "NEW_SENDERS_PER_POLL", "arrivals/rulePlaybook.ts"],
  ["github/appHook.ts", "LOOKS_PER_HOUR", "github/appHook.ts"],
  ["lead/KinBudget.ts", "USUAL_LIMITS", "lead/KinBudget.ts"],
  ["lead/LeadAccess.ts", "DEFAULT_TEAMMATE_DAILY_TURNS", "lead/KinBudget.ts"],
  ["pulse/draftWake.ts", "DOC_TRIES", "pulse/draftWake.ts"],
  ["pulse/factCards.ts", "MILESTONE_CARDS_PER_PASS", "pulse/factCards.ts"],
  ["pulse/factCards.ts", "NOTICE_CARDS_PER_PASS", "pulse/factCards.ts"],
  ["pulse/prepareSenses.ts", "HEAD_STARTS_PER_DAY", "pulse/KinPulse.ts"],
  ["pulse/prepareSenses.ts", "PREPARES_PER_TURN", "lead/KinEventQueue.ts"],
  ["team/turns.ts", "TEAM_UNITS_CAP", "team/KinTeam.ts"],
  ["team/turns.ts", "TEAM_DAILY_SHARE", "team/KinTeam.ts"],
  ["work/billMail/billSenderCards.ts", "DAILY_CARDS", "work/billMail/billSenderCards.ts"],
] as const;

it("requires an explicit decision for new limit declarations", () => {
  const sources = new Map<string, string>();
  for (const path of NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!path.endsWith(".ts") || /\.(test|testkit|spec)\.ts$/.test(path)) continue;
    sources.set(path, NodeFS.readFileSync(new URL(path, root), "utf8"));
  }
  const allowed = new Set(
    Object.entries(exceptions).flatMap(([path, names]) =>
      names.split(" ").map((name) => `${path}:${name}`),
    ),
  );
  for (const [path, name, consumer] of wired) {
    if (!sources.get(path)?.includes(name)) continue;
    expect(sources.get(consumer), `${path}:${name} consumer`).toMatch(/yield\* agentWorkLimits\b/);
    allowed.add(`${path}:${name}`);
  }
  const unclassified = [...sources].flatMap(([path, source]) =>
    [...source.matchAll(declaration)].flatMap(([, name]) =>
      name !== undefined && limitName.test(name) && !allowed.has(`${path}:${name}`)
        ? [`${path}:${name}`]
        : [],
    ),
  );
  expect(
    unclassified,
    "Wire discretionary caps to agentWorkLimits; name exceptions explicitly",
  ).toEqual([]);
});
