// @effect-diagnostics-next-line nodeBuiltinImport:off -- this test audits declarations on disk.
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
  "blocks/KinBlocks.ts": "ATTEMPTS",
  "chat/KinChatService.ts": "KIN_REPLY_PICTURES_MAX",
  "chat/attachmentTile.ts": "MAX_BYTES",
  // Ephemeral typing fan-out per chat: a wire throttle, not agent work.
  "chat/typing.ts": "TYPING_CHAT_MAX_PER_SEC",
  "chat/inboxResume.ts": "MAX_CHECKPOINTS MAX_ROWS MAX_CHANGES",
  "connections/ConnectionsService.ts": "SENT_LOOK_MAX CALENDAR_READ_LIMIT",
  "connections/GitHubLogin.ts": "SIGN_IN_LIMIT MAX_OUTPUT",
  // SERIES_INSTANCE_MAX_PAGES bounds vendor /instances pagination on infinite series (fails closed to Confirm).
  "connections/MailProvider.ts": "AGENDA_LIMIT SERIES_INSTANCE_MAX_PAGES",
  "connections/MailTools.ts": "MAX_RECIPIENTS",
  "connections/Sending.ts":
    "MAX_RECIPIENTS MAX_INVITEES MAX_BODY MAX_ATTACHMENTS MAX_ATTACHMENT_BYTES MAX_CARD_ARGS",
  "connections/ghTool.ts": "MAX_DOWNLOAD_BYTES",
  "connections/limits.ts": "CONNECTION_LIMITS",
  "dreaming/edits.ts": "EDIT_SIDE_MAX COMPARED_MAX EDITS_PER_NIGHT CHANGED_PER_EDIT",
  "dreaming/retryWindow.ts": "DREAM_DRAIN_LIMIT",
  "files/agentReads.ts": "LIMIT",
  "files/core.ts": "COPY_MAX_BYTES",
  "files/names.ts": "MAX_DEPTH MAX_CHAIN",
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
  "github/GitHubWatch.ts": "THREADS_PER_LOOK DIFF_CAP",
  "github/KinGitHubApp.ts": "MAX_PAGES COMMAND_CAP READ_LIMIT",
  "github/appSetup.ts": "NAME_MAX",
  "github/askedFor.ts": "TITLE_MAX",
  "github/fakeGitHub.ts": "PLAN_LIMIT",
  "github/githubTriggers.ts": "TEXT_CAP",
  "github/headChecks.ts": "NAME_MAX",
  "github/hookHttp.ts": "HOOK_MAX_BODY_BYTES NUMBERS_MAX",
  "github/repoRead.ts": "META_LIMIT CONTENTS_LIMIT RAW_LIMIT",
  "handler/stale.ts": "GIVE_UP_MS",
  "host/troubleCauses.ts": "MAX_DETAIL",
  "lead/Handoff.ts": "RELAY_MAX",
  "lead/KinEventQueue.ts": "RUN_ATTEMPTS",
  "lead/LeadDelivery.ts": "CARD_TAP_DEADLINE_MS DELIVERY_DEADLINE_MS EXCERPT_MAX",
  "lead/LeadMemory.ts": "TEAM_CAP_REFUSAL",
  "lead/LeadPrompt.ts":
    "SESSION_CHANGES_CAP RECENT_BODY_LIMIT BUDGET_LOW_PERCENT FEEDBACK_LIMIT INDEX_MAX_LINES ATTACHED_NAME_LIMIT",
  "lead/OutsideContent.ts": "READS_MAX PART_MAX RENDERED_MAX PAGE_CONTINUES_PER_TURN",
  "lead/RoutineContent.ts": "GITHUB_BUDGET OUTCOMES_CAP",
  "lead/agentPage.ts": "CHARACTER_MAX PLAYBOOKS_MAX PLAYBOOKS_READ_MAX",
  "lead/characters.ts": "LINE_CAP",
  "lead/dayRecord.ts": "LIST_CAP",
  "lead/declinedSection.ts": "DECLINED_CAP",
  // An added agent's catch-up: a fixed prompt-size ceiling and its shape.
  "lead/groupDigest.ts": "GROUP_DIGEST_MAX_BYTES LINE_CHAR_MAX RECENT_SAMPLE_MAX",
  "lead/providerPlanWindows.ts": "MAX_AGE",
  // The daily-turn notice's id prefix and text; the cap itself is DEFAULT_TEAMMATE_DAILY_TURNS.
  "lead/queueForMessage.ts": "LIMIT_ID LIMIT_NOTICE",
  "lead/routeCard.ts": "LABEL_MAX",
  "lead/routines.ts": "ROUTINE_MAX_LINES LINE_MAX TEXT_MAX",
  "lead/runSilence.ts": "MAX_RUN_MS MAX_RUN_STEERS",
  "lead/seat.ts": "PEOPLE_CAP LISTED_CAP",
  "lead/sessionCarry.ts": "FORK_MAX_CONTEXT_TOKENS FINGERPRINT_ROWS_LIMIT SESSION_HISTORY_LIMIT",
  "lead/sessionChanges.ts": "CHANGE_ROWS_LIMIT OVERFLOW_GROUPS_LIMIT CHAT_CURSOR_LIMIT",
  "lead/startedSection.ts": "TASKS_CAP HANDOFFS_CAP ASSIGNED_CAP RELAYS_CAP",
  "lead/toolCatalog.ts": "SUMMARY_MAX_CHARS",
  "lead/turn/shellOutsideRead.ts": "MAX_NESTED_SHELLS",
  "mcp/KinToolGate.ts": "TASK_LIMIT_REFUSAL",
  // Server-survival bounds on outside media fetching and caching; not agent work.
  "media/KinOutsideMedia.ts":
    "OUTSIDE_MEDIA_MAX_REDIRECTS OUTSIDE_MEDIA_CACHE_MAX_BYTES OUTSIDE_MEDIA_STREAM_MAX_BYTES SNIFF_CACHE_MAX",
  "memory/MemoryChanges.ts": "PREVIEW_MAX",
  "memory/MemoryLander.ts": "MAX_BATCHES_PER_RUN",
  "memory/MemoryPullRequests.ts": "MAX_OPEN_PAGES MAX_RUNS CHECK_DEADLINE",
  "memory/decisions.ts": "TITLE_MAX",
  "memory/keeping.ts": "BODY_MAX QUOTE_MAX",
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
  "push/KinPushDevices.ts": "KIN_PUSH_DEVICES_PER_PERSON",
  "push/KinPushSender.ts": "KIN_APNS_PAYLOAD_MAX KIN_FCM_DATA_MAX WITHDRAW_PAYLOAD_MAX",
  "push/turnAsks.ts": "MAX_TURNS",
  "questions/KinAsks.ts": "CLOSE_TEXT_MAX HOST_LIFE_MAX_MS",
  "questions/openQuestions.ts": "TELL_PER_PASS",
  "recommend/KinRecommend.ts": "LIST_CAP",
  "recommend/card.ts": "LABEL_MAX DAILY_LIMIT_LABEL",
  "recommend/rules.ts": "DAILY_LIMIT LIMIT_DAYS LIMIT_WINDOW_DAYS",
  "reply/KinReplyBridge.ts": "LINE_MAX",
  "reply/classify.ts": "NOTE_MAX_CHARS LABEL_MAX_CHARS",
  // Streaming HTML parser guard for unclosed tags; safety bound, not agent work.
  "sales/pageText.ts": "MAX_TAG_BUFFER",
  "sales/read.ts": "PLAIN_ADDRESS_MAX",
  "sales/webPage.ts": "REDIRECTS_MAX TITLE_MAX MAX_SKIP_WIRE_BYTES",
  // A screen read size, says how many it left out; not agent work.
  "spaces/KinSpaces.ts": "CLIENT_CAP",
  "tasksKey/chat.ts": "KEY_TEAM_MESSAGE_MAX_LENGTH",
  "tasksKey/tasks.ts": "LIST_CAP",
  "textLimits.ts": "MAIL_BODY_MAX NOTES_MAX",
  "triggers/githubReaders.ts": "ITEMS_PER_QUERY",
  "triggers/nativeTap.ts": "HANDOFF_LIMIT_MS",
  "watches/kinds/taskOut.ts": "FIND_CAP",
  "watches/kinds/turnFailed.ts": "FIND_CAP",
  "watches/readRpcs.ts": "LIST_CAP",
  "widgets/cardActions.ts": "LABEL_MAX",
  "widgets/choiceCard.ts": "DETAIL_MAX",
  "work/KinImport.ts": "MAX_ROWS MAX_LINE_CHARS MAX_FILE_BYTES MAX_LISTED",
  "work/KinRecords.ts": "MOVE_ROWS_CAP TOTALS_CAP",
  "work/billCutterProtocol.ts": "MAX_BILL_BOXES TILE_MAX_PIXELS",
  "work/billMail/billCatchUp.ts": "CATCH_UP_MAIL_LIMIT MAX_SAVED_SEARCHES",
  "work/billMail/billMailReads.ts": "MAX_DUE MAX_PDFS",
  "work/companyProfile.ts": "WAITING_MAX",
  "work/crm.ts": "SUMMARY_CAP",
  "work/deals.ts":
    "CONCERN_LABEL_MAX CONCERN_HEARD_MAX CONCERNS_MAX KIN_DEAL_QUOTES_CAP KIN_DEAL_CONCERNS_CAP PIPELINE_MINE_CAP WEEK_ROWS_CAP KIN_DEAL_PROMISES_CAP",
  "work/docBody.ts": "DOC_BODY_MAX",
  "work/draftOpening.ts": "DRAFT_TEXT_MAX OPENING_MAX",
  "work/importUndo.ts": "MAX_LISTED",
  "work/leadMoney.ts": "CARD_DETAIL_MAX",
  "work/leadStatements.ts": "CHAT_LIMIT",
  "work/moneyAnswers.ts": "REPEATS_PER_ENTRY",
  "work/moneyViews.ts": "DATES_CAP SUGGESTED_CAP",
  "work/offerings.ts": "INDEX_MAX",
  "work/ownerWork.ts": "KIN_TASK_HISTORY_READ_MAX",
  "work/playbooks.ts": "INDEX_MAX LINE_MAX",
  "work/promises.ts": "FROM_MAX",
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
  "work/workStream.ts": "REPLAY_LIMIT",
  "work/zipStream.ts": "LIMIT",
};

const wired = [
  ["arrivals/ruleDraft.ts", "DEFAULT_MAIL_RULE_CAP", "arrivals/ruleLimit.ts"],
  ["chat/KinChatService.ts", "KIN_WAKEUP_MESSAGE_LIMIT", "chat/KinChatService.ts"],
  ["chat/KinChatService.ts", "KIN_WAKEUP_CHAR_LIMIT", "chat/KinChatService.ts"],
  ["dreaming/DreamRunner.ts", "DREAM_RUNS_ON_A_SPENT_BUDGET", "lead/KinBudget.ts"],
  ["floor/FloorManager.ts", "FLOOR_MAX_AGENT_TURNS", "floor/KinFloor.ts"],
  ["floor/KinFloor.ts", "NOTICE_LIMIT", "floor/KinFloor.ts"],
  ["github/githubTriggers.ts", "TRIAGE_REPLIES", "github/GitHubWatch.ts"],
  ["github/issueCommentText.ts", "MAX_COMMENT", "github/boundIssue.ts"],
  ["pulse/checkInCatchUp.ts", "CATCH_UP_MS", "pulse/checkInCatchUp.ts"],
  ["pulse/outside.ts", "NEW_SENDERS_PER_POLL", "arrivals/rulePlaybook.ts"],
  ["github/appHook.ts", "LOOKS_PER_HOUR", "github/appHook.ts"],
  ["github/GitHubWatch.ts", "AUTO_WAKES_PER_HOUR", "github/GitHubWatch.ts"],
  ["github/GitHubWatch.ts", "WAKES_PER_LOOK", "github/GitHubWatch.ts"],
  ["github/GitHubWatch.ts", "PER_THREAD_HOURLY", "github/GitHubWatch.ts"],
  ["github/GitHubWatch.ts", "STALE_MS", "github/GitHubWatch.ts"],
  ["lead/KinBudget.ts", "USUAL_LIMITS", "lead/KinBudget.ts"],
  ["lead/LeadAccess.ts", "DEFAULT_TEAMMATE_DAILY_TURNS", "lead/KinBudget.ts"],
  ["pulse/draftWake.ts", "DOC_TRIES", "pulse/draftWake.ts"],
  ["pulse/factCards.ts", "MILESTONE_CARDS_PER_PASS", "pulse/factCards.ts"],
  ["pulse/factCards.ts", "NOTICE_CARDS_PER_PASS", "pulse/factCards.ts"],
  ["pulse/prepareSenses.ts", "HEAD_STARTS_PER_DAY", "pulse/KinPulse.ts"],
  ["pulse/prepareSenses.ts", "PREPARES_PER_TURN", "lead/KinEventQueue.ts"],
  ["questions/askPerson.ts", "ASKED_FOR_PER_PERSON", "questions/askPerson.ts"],
  ["scheduled/personal.ts", "MEMBER_SCHEDULE_LIMIT", "scheduled/personal.ts"],
  ["team/turns.ts", "TEAM_MAX_MESSAGES", "team/KinTeam.ts"],
  ["team/turns.ts", "TEAM_UNITS_CAP", "team/KinTeam.ts"],
  ["team/turns.ts", "TEAM_MAX_NAMED", "team/KinTeam.ts"],
  ["team/turns.ts", "TEAM_AGENT_STARTED_PER_DAY", "team/KinTeam.ts"],
  ["team/turns.ts", "TEAM_OPEN_AT_ONCE", "team/KinTeam.ts"],
  ["team/turns.ts", "TEAM_DAILY_SHARE", "team/KinTeam.ts"],
  ["why/sharedMemoryCaps.ts", "SHARED_WRITES_PER_DAY", "lead/LeadMemory.ts"],
  ["why/sharedMemoryCaps.ts", "SHARED_BYTES_PER_DAY", "lead/LeadMemory.ts"],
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
