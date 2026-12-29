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
  "blocks/AvalonBlocks.ts": "ATTEMPTS",
  "chat/attachmentTile.ts": "MAX_BYTES",
  // How much of a question one of Avalon's own lines quotes: a display cut, not agent work.
  "chat/refNames.ts": "QUOTE_MAX",
  // Ephemeral typing fan-out per chat: a wire throttle, not agent work.
  "chat/typing.ts": "TYPING_CHAT_MAX_PER_SEC",
  "chat/inboxResume.ts": "MAX_CHECKPOINTS MAX_ROWS MAX_CHANGES",
  "connections/ConnectionsService.ts": "CALENDAR_READ_LIMIT",
  "connections/GitHubLogin.ts": "SIGN_IN_LIMIT MAX_OUTPUT",
  "connections/Google.ts": "UPLOAD_MAX",
  // SERIES_INSTANCE_MAX_PAGES bounds vendor /instances pagination on infinite series (fails closed to Confirm).
  "connections/MailProvider.ts": "SERIES_INSTANCE_MAX_PAGES",
  // Thread ids a page cursor carries so the next page skips them: the cursor's size, not agent work.
  "connections/Microsoft.ts": "THREAD_CURSOR_SEEN_MAX",
  // A scanned PDF's pages drawn in one read; the turn's allowance is the chat upload one.
  "connections/mailAttachmentRead.ts": "PAGES_PER_READ",
  "connections/ghTool.ts": "MAX_DOWNLOAD_BYTES",
  "connections/limits.ts": "CONNECTION_LIMITS",
  // How often Avalon itself tries a failed read again; the agent may always call again.
  "connections/outsideFailure.ts": "READ_TRIES",
  "dreaming/edits.ts": "EDIT_SIDE_MAX COMPARED_MAX CHANGED_PER_EDIT CHANGED_PART_MAX",
  "dreaming/retryWindow.ts": "DREAM_DRAIN_LIMIT",
  // The server's own bookkeeping of fenced launches it answers for, not agent work.
  "fence/AgentFence.ts": "MAX_TRACKED_LAUNCHES",
  "fence/safeGit.ts": "MAX_CACHED_REPOSITORIES SETTLED_MS MAX_INCLUDED_FILES",
  "files/agentReads.ts": "LIMIT",
  "files/core.ts": "SAVE_MAX_BYTES",
  "files/names.ts": "MAX_DEPTH MAX_CHAIN",
  "files/otherDocuments.ts": "CAPS",
  // How much one turn's sandbox copies out: a host disk and memory bound, not agent work.
  "files/sandboxEntries.ts": "SANDBOX_MAX_FILES SANDBOX_MAX_BYTES",
  // Which pictures a list row's tile is made from or sent whole: host memory and list weight.
  "files/tile.ts": "SOURCE_MAX_BYTES ORIGINAL_MAX_BYTES ORIGINAL_MAX_EDGE",
  "files/zipParts.ts": "ZIP_CAPS",
  "gendocs/brand.ts": "LOGO_CAPS",
  "gendocs/compute.ts": "COMPUTE_BUDGET",
  "gendocs/recipe.ts": "MAX_TEXT MAX_ROWS",
  "gendocs/references.ts": "REFERENCE_CAPS",
  "gendocs/render.ts": "RENDER_LIMITS",
  "gendocs/returnPath.ts": "RETURN_CAPS",
  "gendocs/svgCheck.ts": "MAX_ELEMENTS MAX_DEPTH",
  "gendocs/tables.ts": "TABLE_BUDGET",
  "handoffEntry.ts": "MAX_NAME_LENGTH",
  "gendocs/toolchain.ts": "MAX_FONT_BYTES MAX_DOWNLOAD_BYTES MAX_UNPACKED_BYTES MAX_MEMBERS",
  "gendocs/workspace.ts": "MAX_RECIPE_BYTES MAX_RECIPE_MD_BYTES MAX_RECIPES MAX_RECIPE_FILES",
  // REPOS_*, EVENTS_*, CHECKS_*, and COMMENTS_*: REST page caps and page sizes to stay under AvalonGitHubLogin's 512 KB output cap.
  // COMPANY_THREAD_HOURLY: unconditional anti-loop ceiling (20 wakes/hour) on company GitHub threads.
  // AGENT_PULLS_PER_LOOK: per-poll round-robin slice for conditional agent PR checks (never drops PRs).
  "github/GitHubWatch.ts":
    "COMPANY_THREAD_HOURLY THREADS_PER_LOOK AGENT_PULLS_PER_LOOK DIFF_CAP REPOS_MAX REPOS_PER_PAGE REPOS_FALLBACK_PER_PAGE EVENTS_MAX EVENTS_PER_PAGE EVENTS_FALLBACK_PER_PAGE CHECKS_MAX CHECKS_PER_PAGE CHECKS_FALLBACK_PER_PAGE COMMENTS_MAX COMMENTS_PER_PAGE COMMENTS_FALLBACK_PER_PAGE",
  "github/AvalonGitHubApp.ts": "COMMAND_CAP READ_LIMIT",
  "github/appSetup.ts": "NAME_MAX",
  "github/askedFor.ts": "TITLE_MAX",
  "github/fakeGitHub.ts": "PLAN_LIMIT",
  "github/githubTriggers.ts": "TEXT_CAP",
  "github/headChecks.ts": "NAME_MAX",
  "github/hookHttp.ts": "HOOK_MAX_BODY_BYTES NUMBERS_MAX",
  "github/repoRead.ts": "META_LIMIT CONTENTS_LIMIT",
  "handler/stale.ts": "GIVE_UP_MS",
  "host/troubleCauses.ts": "MAX_DETAIL",
  "lead/AvalonEventQueue.ts": "RUN_ATTEMPTS QUICK_TRIES",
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
  // The helper count is in avalon_helpers' schema and description; findings are a fixed reply size.
  "lead/helperBatch.ts": "HELPER_LIMIT FINDINGS_MAX",
  "lead/providerPlanWindows.ts": "MAX_AGE",
  // The daily-turn notice's id prefix and text; the cap itself is DEFAULT_TEAMMATE_DAILY_TURNS.
  "lead/queueForMessage.ts": "LIMIT_ID LIMIT_NOTICE",
  // Runaway-turn safety breaker stopping consecutive refused tool calls, not a discretionary work cap.
  "lead/refusalLoop.ts": "AVALON_MAX_CONSECUTIVE_REFUSALS",
  "lead/routeCard.ts": "LABEL_MAX",
  "lead/routines.ts": "ROUTINE_MAX_LINES LINE_MAX TEXT_MAX",
  // A stalled provider turn's silence ceiling and the tries to stop it: they free the chat's lock
  // and background slot. A run that keeps reporting is never cut.
  "lead/runSilence.ts": "MAX_SILENCE_MS MAX_STOP_ATTEMPTS",
  "lead/seat.ts": "PEOPLE_CAP LISTED_CAP",
  "lead/sessionCarry.ts": "FORK_MAX_CONTEXT_TOKENS FINGERPRINT_ROWS_LIMIT SESSION_HISTORY_LIMIT",
  "lead/sessionChanges.ts": "CHANGE_ROWS_LIMIT CHAT_CURSOR_LIMIT",
  "lead/startedSection.ts": "TASKS_CAP HANDOFFS_CAP",
  "lead/toolCatalog.ts": "SUMMARY_MAX_CHARS",
  // The page-drawing child's output buffer, sized from the turn's picture allowance: host memory.
  "lead/turn/pdfPageImages.ts": "MAX_WORKER_STDOUT_BYTES",
  "lead/turn/shellOutsideRead.ts": "MAX_NESTED_SHELLS",
  // One voice note's decoded audio, and the chunks and boxes read to find it: host memory and
  // parser guards. The agent is told a longer note has no transcript.
  "lead/turn/content.ts": "VOICE_PCM_MAX_BYTES MAX_WAV_CHUNKS MAX_ISOBMFF_BOXES",
  "mcp/AvalonToolGate.ts": "TASK_LIMIT_REFUSAL",
  // Server-survival bounds on outside media fetching and caching, a per-viewer queue (never a
  // refusal) and the disk budget; not agent work.
  "media/AvalonOutsideMedia.ts":
    "OUTSIDE_MEDIA_MAX_REDIRECTS OUTSIDE_MEDIA_CACHE_MAX_BYTES OUTSIDE_MEDIA_STREAM_MAX_BYTES SNIFF_CACHE_MAX OUTSIDE_MEDIA_FETCHES_PER_VIEWER OUTSIDE_MEDIA_CACHE_BUDGET",
  // In-memory LRU bounds for commit history, head snapshots, and undo records; not agent work.
  "memory/Memory.ts": "COMMIT_LOG_CAP SNAPSHOT_HEAD_CAP",
  "memory/MemoryWriter.ts": "UNDO_RECORDS_CAP",
  "memory/MemoryChanges.ts": "PREVIEW_MAX",
  "memory/decisions.ts": "TITLE_MAX",
  "open/AvalonOpen.ts": "ROW_CAP",
  // The unauthenticated invite accept: tries per address and the addresses remembered, not agent work.
  "people/http.ts": "ACCEPT_RATE_MAX_ATTEMPTS ACCEPT_RATE_MAX_KEYS",
  "people/leaver.ts": "LABEL_MAX",
  "persistence/migrations/K210_PartnerReimbursements.ts": "MAX_FIELDS",
  "pulse/AvalonPulse.ts": "READ_CAP",
  "pulse/checkIn.ts": "OUTSIDE_CAP CONVERSATION_HOLD_CAP_MS",
  "pulse/nowState.ts": "CONNECTION_LIMIT",
  "pulse/people.ts": "SCREEN_CAP",
  "pulse/prompt.ts": "SECTION_CAP CHECK_IN_CAP",
  "pulse/senses/capped.ts": "SENSE_CAP",
  "pulse/told.ts": "MAX_FAILED_ATTEMPTS",
  "push/AvalonPushSender.ts": "AVALON_APNS_PAYLOAD_MAX AVALON_FCM_DATA_MAX WITHDRAW_PAYLOAD_MAX",
  "push/retryPush.ts": "PUSH_RETRY_AFTER_MAX",
  "push/turnAsks.ts": "MAX_TURNS",
  "questions/openQuestions.ts": "TELL_PER_PASS",
  "reply/AvalonReplyBridge.ts": "LINE_MAX",
  "reply/classify.ts": "NOTE_MAX_CHARS LABEL_MAX_CHARS",
  // Per-call batch size safety bounds; not discretionary agent work caps.
  "runtime/NotificationPolicy.ts": "MAX_COALESCE_ITEMS",
  "runtime/TriggerPipeline.ts": "MAX_BATCH_SIZE",
  // Streaming HTML parser guard for unclosed tags; safety bound, not agent work.
  "sales/pageText.ts": "MAX_TAG_BUFFER",
  "sales/webPage.ts": "REDIRECTS_MAX TITLE_MAX MAX_SKIP_WIRE_BYTES",
  "tasksKey/chat.ts": "KEY_TEAM_MESSAGE_MAX_LENGTH",
  "triggers/githubReaders.ts": "ITEMS_PER_QUERY",
  "triggers/nativeTap.ts": "HANDOFF_LIMIT_MS",
  // How many reasons one answer carries and how far back it reads: answer size, not work.
  "agentReasons/agentRead.ts": "WHY_READ_CAP WHY_SEARCH_CAP MAX_HOURS",
  "bills/billCutterProtocol.ts": "MAX_BILL_BOXES TILE_MAX_PIXELS",
  // Header segments walked in one JPEG before it is read as damaged: a parser guard, not agent work.
  "bills/billPhotoForModel.ts": "MAX_JPEG_HEADER_SEGMENTS",
  "bills/billMail/billCatchUp.ts": "CATCH_UP_MAIL_LIMIT MAX_SAVED_SEARCHES",
  "bills/billMail/billMailReads.ts": "MAX_DUE MAX_PDFS",
  "docs/docBody.ts": "DOC_BODY_MAX",
  // Payment cards outside text may ask for in one turn: a guard against flooding the owner.
  "work/draftOpening.ts": "DRAFT_TEXT_MAX OPENING_MAX",
  "work/offerings.ts": "INDEX_MAX",
  // What one owed-expense or repayment card shows: the vendor kept, its rows and their tables.
  "work/playbooks.ts": "INDEX_MAX LINE_MAX",
  "work/referenceRates.ts": "MAX_BYTES",
  "work/statements/bankAlertMailReading.ts": "MAX_TEXT",
  "work/statements/statementFiles.ts": "STATEMENT_CAPS POINTS_PER_CHARACTER",
  "work/statements/statementReader.ts": "READER_LIMITS",
  "work/statements/statementTable.ts": "LINE_CAPS",
  // Screen layout: one primary add and three more, not a cap on agent calls or changes.
  // Quiet waits before blob cleanup holds new uploads back: lock fairness, not agent work.
  "storage/BlobRefs.ts": "MAX_QUIET_RETRIES",
  // Read sizes for one memory call: bounded queries and a prompt-size ceiling, not agent work.
  "storage/ScopedMemoryStore.ts":
    "MEMORY_LIST_LIMIT MEMORY_INDEX_LIMIT MEMORY_HISTORY_LIMIT MEMORY_SNAPSHOT_MAX_CHARS",
  // ZIP32 byte offsets and central directory counts, not an agent allowance.
  "work/exportSize.ts": "MAX_BYTES MAX_ITEMS",
  "work/zipStream.ts": "LIMIT",
  // A loop guard on the company's own automations: what comes past it waits and is passed on
  // together, and whoever looks after the automation is told. Chained automations stop at two.
  "spaceEngine/triggers/limits.ts": "MAX_CHAIN_DEPTH MAX_AGENT_TURNS_PER_HOUR MAX_NOTICES_PER_HOUR",
  "spaceEngine/triggers/evaluate.ts": "TITLE_MAX PROMPT_MAX",
  // What a running turn is counted for before its cost is known, and how much text a card or a
  // prompt line holds: arithmetic and wording, not agent work.
  "lead/AvalonBudget.ts": "TURN_SHARE",
  "lead/LeadMemory.ts": "SCHEDULE_WORDS_MAX",
  "lead/context/constants.ts": "OWN_WORDS_CAP",
  // Page, answer and memory sizes of the Spaces engine; what is left out is counted or paged.
  "spaceEngine/brief/brief.ts": "WEEKLY_CAP",
  // Longer than a button's own line holds, what a role gives is said whole on the card instead.
  "spaceEngine/build/askToOpen.ts": "LINE_MAX",
  "spaceEngine/build/buildStudio.ts": "MAX_SANDBOXES MAX_PREV_BODIES ADD_TRIES",
  "spaceEngine/build/tools.ts": "FOUND_PER_KIND",
  "spaceEngine/checker/process.ts": "CHECKER_LIMITS",
  "spaceEngine/history/service.ts": "DEFAULT_LIMIT MAX_LIMIT",
  "spaceEngine/live/stream.ts": "BURST_MAX MAX_RECORDS_NAMED CACHE_CAP",
  "spaceEngine/search/rank.ts": "SNIPPET_MAX",
  "spaceEngine/search/sqlSearch.ts": "DEFAULT_LIMIT",
  // How long one question of a page may take while a person waits: an agent's reads have no limit.
  "spaceEngine/store/readTurns.ts": "SCREEN_LIMIT",
  "spaceEngine/transfer/exportCsv.ts": "MAX_EXPORT_BYTES",
};

const wired = [
  ["arrivals/ruleDraft.ts", "DEFAULT_MAIL_RULE_CAP", "arrivals/ruleLimit.ts"],
  ["dreaming/DreamRunner.ts", "DREAM_RUNS_ON_A_SPENT_BUDGET", "lead/AvalonBudget.ts"],
  ["floor/AvalonFloor.ts", "NOTICE_LIMIT", "floor/AvalonFloor.ts"],
  ["pulse/checkInCatchUp.ts", "CATCH_UP_MS", "pulse/checkInCatchUp.ts"],
  ["pulse/outside.ts", "NEW_SENDERS_PER_POLL", "arrivals/rulePlaybook.ts"],
  ["github/appHook.ts", "LOOKS_PER_HOUR", "github/appHook.ts"],
  // Loop guards: always on someone else's repo or with an outsider, a host limit on the company's own.
  ["github/GitHubWatch.ts", "PER_THREAD_HOURLY", "github/GitHubWatch.ts"],
  ["github/githubTriggers.ts", "TRIAGE_REPLIES", "github/GitHubWatch.ts"],
  ["lead/AvalonBudget.ts", "USUAL_LIMITS", "lead/AvalonBudget.ts"],
  ["lead/LeadAccess.ts", "DEFAULT_TEAMMATE_DAILY_TURNS", "lead/AvalonBudget.ts"],
  ["bills/billMail/billSenderCards.ts", "DAILY_CARDS", "bills/billMail/billSenderCards.ts"],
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
