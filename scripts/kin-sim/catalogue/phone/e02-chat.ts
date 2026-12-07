import type { CatalogueEntry } from "../../types.ts";
import { A, O, NT, screen } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const F = "features/chats/KinChatScreen.tsx";
  const REACH = "Home → Chats → a chat (kin/:env/:org/chats/:chatId)";
  const c = screen(out, "chat", "Chat", REACH, A, F);
  c(
    "loading",
    "loading",
    921,
    "kin.chat.subscribe has not emitted (Initial) while connected: loading strip under the bar, empty body",
  );
  c(
    "offline",
    "offline",
    948,
    'kin.chat.subscribe Initial and host link offline (sim: offline ms before opening): "This chat loads when…" + Reconnect',
  );
  c(
    "offline-reconnect-failed",
    "offline:reconnect-failed",
    "features/chats/components/KinScreenState.tsx:246",
    "offline, Reconnect tapped, attempt ended without connecting",
  );
  c(
    "no-host",
    "refused:no-host",
    950,
    "route environment has no Kin (host none): Kin-only copy with Connect, else dead end to Environments",
    { roles: O },
  );
  c(
    "unpaired",
    "refused:unpaired",
    965,
    "chat link names an environment this phone never paired / removed (deep link from push or share)",
  );
  c(
    "unauthorized",
    "refused:unauthorized",
    991,
    "kin.chat.subscribe fails with EnvironmentAuthorizationError on an owner device",
    { roles: O },
  );
  c(
    "access-ended",
    "refused:access-ended",
    982,
    "teammate device, session rejected (EnvironmentAuthorizationError): access ended + Join again",
    { roles: NT },
  );
  c(
    "no-identity",
    "refused:no-identity",
    997,
    "kin.orgs.list answers with no person for this session",
  );
  c(
    "gone-left",
    "refused:removed-from-chat",
    998,
    'kin.chat.subscribe state value.left = true: "You were removed from this chat" + Back',
  );
  c(
    "gone-disabled",
    "refused:kin-disabled",
    998,
    'kin.chat.subscribe closes with reason "disabled": "Avalon Flow is turned off on this server"',
  );
  c(
    "gone-limit",
    "refused:too-many-chats",
    998,
    'kin.chat.subscribe closes with reason "limit": "Too many chats are open"',
  );
  c(
    "gone-not-found",
    "refused:not-found",
    998,
    'kin.chat.subscribe closes with reason "not_found" or "not_allowed": "This chat isn\'t available"',
  );
  c(
    "error-orgs",
    "failed:orgs",
    1011,
    "kin.orgs.list fails non-transiently (probe error): ErrorBanner + Retry refreshes orgs",
  );
  c(
    "error-chat",
    "failed:stream",
    1011,
    'kin.chat.subscribe fails before any state loaded, connected: "Avalon Flow didn\'t answer." + Retry',
  );
  c(
    "error-after-load",
    "failed:stream-after-load",
    1902,
    "kin.chat.subscribe fails after the feed loaded while connected: ErrorBanner + Retry above the cached feed",
  );
  c(
    "stale-offline",
    "offline:stale",
    1936,
    'feed loaded, then offline: floating "Offline. Last updated <time>." notice above the composer with Reconnect',
  );
  c(
    "stale-reconnecting",
    "reconnecting:stale",
    1936,
    "feed loaded, socket dropped (sim: drop): stale notice without Reconnect while the supervisor reconnects",
  );
  c(
    "stand-in",
    "held:stand-in",
    1996,
    "another computer's Kin stands in: stand-in line at the top of the feed",
  );
  c(
    "empty-say-hello",
    "empty",
    1953,
    'kin.chat.subscribe with no messages, agent name known: "Say hello to <agent>" + about/emptyDirect',
  );
  c(
    "empty-intro",
    "empty:first-run",
    1886,
    "empty direct chat with a lead: KinIntro (charter, sample prompts, sets-up line) instead of the empty state",
  );
  c(
    "empty-direct-unknown",
    "empty",
    1953,
    'empty direct chat before the phone learns the agent\'s name: "Say hello to get started"',
  );
  c(
    "empty-group",
    "empty",
    1953,
    "empty group / person chat: KIN_CHAT_COPY.none + KIN_CHAT_COPY.empty",
  );
  c(
    "empty-retired",
    "empty:retired",
    1966,
    'empty chat whose agent is retired (kin.lead.retire): "No messages" retired copy',
  );
  c("one", "one", 1721, "chat with one message");
  c("many", "many", 1721, "chat with many messages across days");
  c(
    "huge",
    "huge",
    1721,
    "chat with thousands of messages, very long markdown bodies, wide tables",
  );
  c(
    "load-earlier",
    "paging:available",
    1908,
    "kin.chat.subscribe hasMore and kin.chat.history readable: Load earlier button",
  );
  c(
    "load-earlier-loading",
    "paging:loading",
    1916,
    'kin.chat.history in flight: "Loading earlier…" disabled button',
  );
  c(
    "load-earlier-failed",
    "failed:paging",
    1930,
    "kin.chat.history fails: ErrorBanner + button reads Retry",
  );
  c(
    "landing-on-message",
    "one:landed",
    2040,
    "opened with a message param (push, discussion link): reads back pages to it and marks it",
  );
  c(
    "scroll-to-end",
    "scrolled:up",
    2134,
    "person scrolled away from the end: scroll-to-end button",
  );
  c(
    "new-messages-pill",
    "streaming:unseen",
    2137,
    'kin.chat.subscribe emits messages while scrolled up: "New messages" pill',
  );
  c(
    "group-stop-notice",
    "banner:group-stopped",
    2157,
    "group whose answering agent is paused/stopped (kin.lead.pause / kin.org.pause) or retired silent answerer: notice above composer",
  );
  c(
    "pins-strip",
    "many:pinned",
    2001,
    "kin.chat.pins returns pinned messages: pins strip under the bar",
  );
  c(
    "file-preview",
    "sheet:file",
    2167,
    "tap on an attachment / pending file: FilePreviewModal full screen",
  );
  c("composer", "ready", 1854, "chat open and writable: KinComposer");
  c(
    "composer-retired",
    "refused:retired",
    1832,
    "agent retired (kin.lead.retire) and viewer cannot restore: retired line, no composer",
  );
  c(
    "composer-retired-restore",
    "refused:retired-restorable",
    1837,
    "agent retired and kin.lead.restore permitted: retired line + Restore",
    { roles: O },
  );
  c(
    "composer-retired-restoring",
    "pending:restoring",
    1842,
    'Restore tapped, kin.lead.restore in flight: "Restoring…" disabled',
  );
  c(
    "composer-read-only-agent",
    "refused:read-only",
    1847,
    "chat read-only for this viewer (agent's chat they may only read): kinChatReadOnlyLine agent",
  );
  c(
    "composer-read-only-person",
    "refused:read-only",
    1847,
    "read-only direct chat with a person (who-can-message rule, kin.reach.list): person line",
    { roles: A },
  );
  c(
    "composer-notices-only",
    "refused:notices-only",
    1847,
    "notices-only chat (screen.noticesOnly): KIN_NOTICES_ONLY_LINE",
  );
  c(
    "bar-working",
    "streaming:working",
    868,
    "kin.chat.working / presence shows an agent turn running: bar face animates, presence line",
  );
  c(
    "bar-face-failed",
    "failed:last-turn",
    857,
    "last agent turn failed (kinLastTurnFailed): face shows the failed state",
  );
  c(
    "bar-task-line",
    "many:tasks",
    842,
    "chat has open task widgets: kinChatStatusLine under the title",
  );
  c(
    "bar-privacy-line",
    "one:private-pair",
    434,
    'direct chat with a person: privacy line, or "away" hold line when they are away',
  );
  c(
    "working-sheet",
    "sheet:working",
    2168,
    "tap on the working line: KinWorkingSheet with each running agent and Stop",
  );
  c(
    "waiting-sheet",
    "sheet:waiting",
    2178,
    "messages held to send after the reply: KinWaitingSheet",
  );
  c(
    "message-actions",
    "sheet:message-actions",
    2188,
    "long-press a message: KinMessageSheet (copy, react, pin, show what it said, developer row)",
  );
  c(
    "receipt-sheet",
    "sheet:receipt",
    2210,
    "tap a reply footer's receipt: KinTurnReceiptSheet with what the turn changed",
  );
  c(
    "stop-failed",
    "failed:stop",
    1302,
    "kin.lead.interrupt fails: stop state failed, Stop button says Stop again",
  );
  c("mute", "menu:mute", 408, "bar menu Mute / Unmute when kin.chats.mute permitted");
  c("mute-failed", "failed:mute", 409, 'kin.chats.mute fails: "Muting this chat" failure toast');

  const B = "features/chats/components/KinMessageBubble.tsx";
  const m = screen(out, "chat.message", "Chat: message", REACH, A, B);
  m(
    "own-text",
    "message:own",
    415,
    "kin.chat.subscribe message authored by the viewer (row.own): own bubble colours",
  );
  m(
    "agent-text",
    "message:agent",
    415,
    "message with author _tag agent: other bubble, author line",
  );
  m(
    "person-text",
    "message:person",
    498,
    "message from another human in a group: author name, tap opens profile",
  );
  m(
    "system-author",
    "message:system",
    498,
    "message author _tag system (kind system): no author line",
  );
  m(
    "markdown-long",
    "huge",
    417,
    "message body at KinText maximum length with headings, lists, code",
  );
  m(
    "wide-table",
    "message:wide-table",
    443,
    "markdown table wider than the bubble: scroll hint line",
  );
  m(
    "page-layout",
    "message:page",
    342,
    "long agent reply drawn as a page (layout != bubble) with its card as the foot",
  );
  m("deleted", "message:deleted", 431, 'message status "deleted": "Message deleted"');
  m(
    "suggested",
    "message:suggested",
    451,
    'message status "suggested": suggestion label under the body',
  );
  m("edited", "message:edited", 451, 'message with editedAt set: "edited" line');
  m(
    "withdrawn",
    "message:withdrawn",
    196,
    "message with withdrawn set (agent took it back): withdrawn line with why",
  );
  m(
    "ask-status",
    "card:ask-status",
    459,
    "message with askRef and an ending (answered/withdrawn/replaced/expired/moot): status line",
  );
  m(
    "ask-in-place",
    "card:ask-pointer",
    285,
    "group message with askRef pointing to a private card for the viewer: in-place card",
  );
  m("attachments-images", "attachment:image", 509, "message with image attachments: gallery");
  m(
    "attachments-file",
    "attachment:file",
    509,
    "message with file attachments (PDF, doc): file rows",
  );
  m(
    "attachments-only",
    "attachment:only",
    294,
    "message with attachments and no body: no text bubble",
  );
  m(
    "refs",
    "message:refs",
    291,
    "message with refs (doc/task/project): reference chips (KinDocRefs)",
  );
  m(
    "file-chips",
    "message:file-chips",
    290,
    "message with files (KinMessageFileChip): chips per file the reader may see, or not-shared chips",
  );
  m("visual-embed", "visual:embed", 487, "message with a visual embed: framed page-visual row");
  m("chart-embed", "visual:chart", 487, "message with a chart embed");
  m("broken-embed", "visual:broken", 487, "message with a broken embed (KinEmbed broken)");
  m("brief-form", "message:brief", 415, 'message form "brief" (check-in / weekly brief)');
  m(
    "progress",
    "streaming:progress",
    415,
    "message progress true: agent progress update during a running turn",
  );
  m(
    "relay",
    "message:relay",
    764,
    "message with relay set (agent passed words across chats): KinRelayBubble, open discussion link",
  );
  m("origin", "message:origin", 764, "message with origin (person's words Kin passed on)");
  m("when", "message:when", 415, "message names a time (when set): time chip");
  m(
    "lapsed-question",
    "message:lapsed",
    415,
    "message lapsedQuestion set: question nobody answered by its day",
  );
  m(
    "reactions",
    "message:reactions",
    298,
    "kin.messages.react results: reaction chips; own reaction highlighted",
  );
  m(
    "reply-footer",
    "message:receipt",
    590,
    "agent reply with turnChanges: footer line (what changed) opening the receipt",
  );
  m(
    "draft",
    "streaming:draft",
    630,
    "agent reply still streaming (draft row from kin.chat.subscribe): KinDraftBubble",
  );
  m("day-line", "system:day", 1072, "messages on different days: day separator");
  m(
    "fold-line",
    "system:fold",
    "features/chats/components/KinFoldLine.tsx:15",
    'a run of tool/progress rows folded: "N more" fold line, expand/collapse',
  );
  m(
    "system-line",
    "system:line",
    680,
    "system row (kin itself): e.g. a reply that failed, agent paused, member added",
  );
  m(
    "system-retry",
    "failed:reply",
    747,
    "system row with retry (reply failed) and no pending sends: Retry button resends last message",
  );
  m("system-open-chip", "system:open", 736, "system row linking a task/project/deal: open chip");
  m("system-agents-link", "system:agents", 680, "system row about agents: opens KinAgents");
  m(
    "pending-sending",
    "pending:sending",
    1015,
    "kin.messages.send in flight from this phone's outbox: faded bubble, Sending…",
  );
  m(
    "pending-waiting",
    "pending:queued",
    958,
    'outbox entry waiting for a connection (offline): "Waiting for connection" with Edit / Delete',
  );
  m(
    "pending-stuck",
    "pending:stuck",
    957,
    "outbox entry not delivered after stuckInMs: stuck line with Edit / Delete",
  );
  m(
    "pending-failed",
    "failed:send",
    954,
    'kin.messages.send refused (KinChatError): red line "Not sent" with Edit / Delete',
  );
  m(
    "pending-with-files",
    "pending:attachments",
    984,
    "outbox entry with attachments: files faded, Delete only (no Edit)",
  );
  m(
    "pending-delete-confirm",
    "dialog:confirm",
    976,
    'Delete on a pending message: "Delete this message?" confirm',
  );
  m(
    "pending-already-sending",
    "failed:already-sending",
    "features/chats/KinChatScreen.tsx:1027",
    "Edit/Delete after the outbox already handed it to the host: already-sending alert",
  );

  const K = "features/chats/components/KinComposer.tsx";
  const k = screen(out, "chat.composer", "Chat: composer", REACH, A, K);
  k("empty", "empty", 586, "nothing typed: placeholder naming the recipient");
  k("typing", "one", 586, "text typed: Send enabled");
  k("long-text", "huge", 586, "very long draft text: box grows to its cap and scrolls");
  k(
    "mention-list",
    "menu:mentions",
    465,
    "typing @ in a group with mentionable leads: mention suggestions",
  );
  k(
    "attachments-draft",
    "attachment:draft",
    278,
    "photos/files attached to the draft: thumbnails row",
  );
  k(
    "attachments-offline",
    "refused:offline-attachments",
    347,
    'attachments in the draft while disconnected: Send disabled with "Attachments send once the server is connected."',
  );
  k(
    "attachments-too-large",
    "failed:too-large",
    284,
    "photos that cannot be fitted under the size limit (fitKinChatPhotos): too-large line",
  );
  k(
    "upload-failed",
    "failed:upload",
    382,
    "uploading attachments fails (kin.files.upload / attachment upload): Dialog.alert with failure title",
  );
  k("sending", "pending:sending", 572, "send in flight: attach disabled");
  k(
    "send-disabled",
    "disabled",
    631,
    "nothing to send or voice blocking submission: Send disabled",
  );
  k(
    "stop-one",
    "streaming:stop",
    689,
    "empty composer while one agent the viewer may stop works: red Stop",
  );
  k(
    "stop-many",
    "streaming:stop-menu",
    695,
    "several agents working: Stop opens a menu with each and Stop all",
  );
  k(
    "stopping",
    "pending:stopping",
    668,
    "every run stopping (kin.lead.interrupt sent): greyed Stop",
  );
  k("stop-again", "failed:stop", 683, "last kin.lead.interrupt failed: Stop again label");
  k(
    "wait-choice",
    "menu:send-after",
    627,
    'agent working and waiting offered: long-press Send offers "Send after the reply"',
  );
  k("dictation", "recording", 542, "voice input active: dictation bar replaces the field");
  k("dictation-error", "failed:dictation", 514, "voice input error: error with dismiss");
  k("offline", "offline", 304, "composer while disconnected: text sends go to the outbox (queued)");

  const W = "features/chats/widgets/";
  const card = (key: string, name: string, file: string, roles = A) =>
    screen(out, `chat.card.${key}`, `Chat card: ${name}`, `${REACH} → card`, roles, `${W}${file}`);

  const task = card("task", "Task (coding task)", "KinTaskCard.tsx", O);
  for (const [s, st] of [
    ["working", "streaming:working"],
    ["waiting", "held:waiting"],
    ["needs-decision", "card:needs-decision"],
    ["blocked", "card:blocked"],
    ["done", "card:done"],
    ["cancelled", "card:cancelled"],
  ] as const)
    task(
      s,
      st,
      63,
      `task widget state.status "${s.replace("-", "_")}" via kin.chat.subscribe widget revision`,
    );
  for (const r of ["model_not_offered", "signed_out", "unreachable", "usage_limit"])
    task(
      `failed-${r.replaceAll("_", "-")}`,
      `failed:${r}`,
      72,
      `task widget status "failed" with failure "${r}": detail line naming the cause`,
    );
  task(
    "unknown-environment",
    "refused:unknown-environment",
    92,
    "task's environment not in this phone's catalog: line saying it can't open here",
  );
  task("pr-chips", "card:pull-requests", 104, "task with pull requests: PR chips");

  const def = card("deferral", "Deferral (come back later)", "KinDeferralCard.tsx");
  def("heads-up", "card:pending", 136, "deferral phase heads_up: when Kin will act + actions");
  def("asked", "card:pending", 136, "deferral phase asked: waiting on the person");
  def("started", "card:confirmed", 136, "deferral phase started");
  def("closed", "card:closed", 81, "deferral closed or with a summary: two quiet lines");
  def(
    "pending-action",
    "pending:action",
    197,
    "action tapped, kin.widgets.act in flight: spinner on that button, others disabled",
  );
  def("notice-sent", "card:sent", 155, "kin.widgets.act succeeded: sent notice");
  def(
    "notice-stale",
    "failed:stale",
    155,
    "kin.widgets.act answered with a stale revision: warning notice",
  );
  def("notice-error", "failed:act", 155, "kin.widgets.act fails: error notice (alert)");
  def("holding", "held", 198, "card status holding (newer revision pending): buttons disabled");
  def(
    "cant-act",
    "refused:device",
    165,
    'kin.widgets.act not permitted on this device: "answer on …" line',
  );

  const ch = card("choice", "Choice / question / send-this-email", "KinChoiceCard.tsx");
  ch("open-options", "card:pending", 1055, "choice widget open with options for the viewer");
  ch(
    "blocks-question",
    "card:pending",
    945,
    "ask with blocks (kin.asks.get): KinAskShows facts, inputs, buttons",
  );
  ch(
    "send-email",
    "card:pending",
    966,
    "choice with send (Send this email): from / to / body detail",
    { roles: O },
  );
  ch(
    "send-pick-account",
    "card:pick-account",
    197,
    "send card with several accounts to send from: account chooser",
  );
  ch("send-editing", "card:editing", 947, "Edit tapped on a send card: SendEditor in place");
  ch(
    "send-edit-problem",
    "failed:edit",
    441,
    "kin.connections.saveEdited / sendEdited fails while reviewing: problem line",
  );
  ch("send-folded", "card:folded", 986, "long send body folded: Show all");
  ch(
    "send-may-have-gone",
    "failed:may-have-gone",
    992,
    "send card whose earlier send may have gone (mayHaveGone): warning + action",
  );
  ch("draft", "card:draft", 968, "choice with a draft (Draft card)");
  ch("image", "attachment:image", 528, "choice with an image option");
  ch("image-loading", "loading", 552, "choice image uri not yet resolved");
  ch("image-failed", "failed:image", 548, "choice image failed to load");
  ch(
    "pending-tap",
    "pending:answer",
    613,
    "option tapped, kin.widgets.act / kin.choice in flight: tapped option reads chosen",
  );
  ch("answered", "card:confirmed", 1002, "card answered by the viewer or another: answer text");
  ch("answered-notice", "card:sent", 1001, "answered with notice from the act result");
  ch(
    "expired",
    "card:expired",
    1025,
    "choice past its expiry (phase expired, minute tick retires it)",
  );
  ch("ended", "card:ended", 858, "ended ask (answered / expired): question + outcome lines");
  ch(
    "ended-withdrawn",
    "card:withdrawn",
    858,
    "askRef ended withdrawn / replaced / moot: outcome line",
  );
  ch("dismissed", "card:declined", 900, "dismissed choice with Undo when permitted");
  ch("dismissible", "card:pending", 1092, "dismissible choice: Dismiss action");
  ch("held", "held", 1036, "card held for someone (heldFor): held line instead of buttons");
  ch("cant-act", "refused:device", 1032, "kin.widgets.act not permitted on this device");
  ch("notice-stale", "failed:stale", 795, "act result stale: warning colour notice");
  ch("notice-error", "failed:act", 795, "act failed: danger notice");
  ch("blocks-status", "card:status", 1107, "ask blocks with a status line (behind, saved)");
  ch("editable-answer", "card:editable", 1140, "answered ask still editable: Change answer");

  const ask = card("ask-blocks", "Question blocks (inputs)", "KinAskBlocks.tsx");
  ask(
    "for-owner-level",
    "card:addressed",
    56,
    'ask addressed to owner level: "For the owner or a co-owner" line',
  );
  ask("for-person", "card:addressed", 62, "ask addressed to a person: their name");
  for (const [k, l] of [
    ["text", 111],
    ["figure", 124],
    ["table", 128],
    ["file", 130],
    ["fallback", 147],
  ] as const)
    ask(`show-${k}`, `card:show-${k}`, l, `ask show block of kind ${k}`);
  ask("input-words", "card:input", 261, "ask input kind words: multiline field");
  ask("input-value", "card:input", 251, "ask input kind value with keyboard format and suggestion");
  ask("input-attach", "attachment:ask", 241, "ask input kind attach: file picker");
  ask("input-attach-uploading", "pending:upload", 361, "attach input uploading the picked file");
  ask(
    "input-fallback",
    "card:fallback",
    231,
    "ask input kind this app does not know: fallback line",
  );
  ask("buttons-pending", "pending:answer", 428, "ask button tapped: loading on it");

  const country = card("country", "Country question", "KinCountryCard.tsx", O);
  country("open", "card:pending", 67, "country card open: choose / offers / Not now");
  country("picker", "sheet:country", 122, "Choose tapped: country sheet");
  country("saving", "pending:answer", 107, "kin.work.answerCountryCard in flight");
  country("failed", "failed:answer", 52, "kin.work.answerCountryCard fails: problem line");
  country("closed", "card:confirmed", 67, "country card no longer open");
  country("cant-act", "refused:device", 67, "not permitted on this device");

  const chart = card("chart", "Chart", "KinChart.tsx");
  chart("figure", "visual:chart", 238, "chart widget with data: plot + legend");
  chart("table", "visual:chart-table", 265, "chart shown as table (accessible / narrow)");
  chart("many-series", "huge", 195, "chart with many series: long legend");

  const vis = card("visual", "Visual (HTML page)", "KinVisual.tsx");
  vis("loading", "loading", 356, "visual asset not yet fetched (kin.docs.render / asset url)");
  vis("shown", "visual:shown", 356, "visual rendered in WebView");
  vis("sensitive", "visual:private", 404, "visual marked sensitive: private mark");
  vis(
    "failed-once",
    "failed:load",
    410,
    "WebView load failed once, or asset read Failure: retry line",
  );
  vis("gone", "failed:not-found", 399, "visual asset gone: gone line");
  vis(
    "blocked-host",
    "refused:blocked-host",
    423,
    "page tried to load from a host not allowed (kin.visuals.hosts.list): Allow / Not now",
    { roles: O },
  );
  card("visual", "Visual (HTML page)", "KinVisualHostAsk.tsx")(
    "allowing",
    "pending:allow",
    89,
    'kin.visuals.hosts.allow in flight: "Allowing…"',
  );
  vis("full-screen", "sheet:visual", 268, "visual opened full screen with Share");

  card("digest", "Digest", "KinDigestCard.tsx")(
    "rows",
    "card:digest",
    41,
    "digest widget: title, rows with link chips",
  );
  const mem = card("memory-changes", "Memory changes", "KinMemoryChangesCard.tsx", O);
  mem("list", "card:pending", 51, "memory_changes widget: items with Undo");
  mem("undone", "card:confirmed", 67, "item undone (kin.memory.undo succeeded)");
  mem("stale", "card:expired", 71, "item undo stale");
  mem("pending", "pending:undo", 81, "kin.memory.undo in flight");
  mem(
    "failed",
    "failed:undo",
    79,
    "kin.memory.undo fails: button reads Try again with failure text",
  );
  card("approval", "Approval (legacy)", "KinApprovalCard.tsx", O)(
    "retired",
    "card:retired",
    7,
    "approval widget: retired-approval notice (KIN_RETIRED_APPROVAL_NOTICE)",
  );

  const doc = card("doc", "Doc / draft doc", "KinDocCard.tsx");
  doc("shown", "card:doc", 48, "doc widget: title, preview, Open / Changes");
  doc(
    "draft-owner",
    "card:draft",
    48,
    "doc draft for an owner-level viewer: Copy / Send up actions",
    { roles: O },
  );
  doc("read-only", "refused:read-only", 48, "doc card in a read-only chat: actions hidden");
  doc("copying", "pending:copy", 165, "Copy in flight");
  doc("sending", "pending:send", 173, "kin.docs.sendUp in flight");

  const st = card("statement", "Bank statement review / password", "KinStatementCards.tsx", O);
  st(
    "open",
    "card:pending",
    204,
    "statement_review status open: matched / choose / unmatched rows with Apply",
  );
  st("matched-rows", "many", 375, "statement rows matched to entries");
  st("choose-rows", "card:choose", 421, "rows needing a choice of match");
  st("unmatched-rows", "card:unmatched", 472, "rows with no match");
  st("rereading", "pending:reread", 224, "kin.work.statementReread in flight");
  st("applying", "pending:apply", 344, "kin.work.statementApply in flight");
  st("applied", "card:confirmed", 326, "statement applied: Undo");
  st("undoing", "pending:undo", 332, "kin.work.statementUndo in flight");
  st("undone", "card:pending", 204, "statement undone: apply again offered");
  st("replaced", "card:expired", 322, "statement replaced by a newer one: no actions");
  st("cant-apply", "refused:not-allowed", 322, "viewer cannot apply (no permission)");
  st(
    "password-locked",
    "card:locked",
    520,
    "statement_password: masked field to unlock (kin.work.statementUnlock)",
  );
  st("password-wrong", "failed:wrong-password", 570, "statement_password status wrong");
  st("password-sending", "pending:unlock", 616, "unlock in flight");
  st("password-opened", "card:confirmed", 621, "opened with password remembered: Forget");

  const bill = card("bill-batch", "Bills added", "KinBillBatchCard.tsx", O);
  bill("batch", "card:pending", 83, "bill_batch widget: bills read from mail with Keep / Review");
  bill("stale-keep", "disabled", 83, "keep action stale: disabled");
  bill("review", "card:review", 96, "bills needing review: Review button to KinBills");
  card("money-in", "Money in against the bank", "KinMoneyInCheckCard.tsx", O)(
    "shown",
    "card:check",
    28,
    "money_in_check widget: rows with Show more",
  );
  card("money-in", "Money in against the bank", "KinMoneyInCheckCard.tsx", O)(
    "superseded",
    "card:expired",
    22,
    "money_in_check superseded by a newer check",
  );

  const soc = card("social", "Social week / social pack", "KinSocialCards.tsx", O);
  soc("week", "card:pending", 199, "social_week widget: posts with Preview / Confirm");
  soc("week-preview", "pending:preview", 263, "preview in flight");
  soc("week-confirm", "pending:confirm", 287, "kin.widgets.act confirm in flight");
  soc("pack", "card:pending", 300, "social_pack widget: posts with Mark posted");
  soc("pack-posted", "pending:posted", 353, "mark posted in flight");
  soc(
    "media-missing",
    "failed:media",
    84,
    "post media missing or failed to load: placeholder thumb",
  );
  soc("notice-error", "failed:act", 50, "act failed: error notice");
  soc("notice-stale", "failed:stale", 50, "act stale: warning notice");

  const ht = card("host-trouble", "Host trouble", "KinHostTroubleCard.tsx", O);
  ht(
    "shown",
    "card:trouble",
    140,
    "host_trouble widget: what went wrong with Free space / Retry / Back up / Open agent / Open connection / Copy details",
  );
  ht(
    "busy",
    "pending:action",
    158,
    "a host action in flight (kin.host.freeSpace / kin.host.retry / kin.host.backUpNow)",
  );
  ht("done", "card:confirmed", 143, "host action succeeded: muted result line");
  ht("failed", "failed:host-action", 143, "host action failed: danger line");
  ht("copied", "card:copied", 99, "Copy details: copied line");

  const mr = card("mail-rule", "Mail rule proposal", "KinMailRuleCard.tsx", O);
  mr("open", "card:pending", 111, "mail_rule widget with actions");
  mr("pending", "pending:action", 137, "action in flight");
  mr("notice", "card:sent", 114, "act notice sent / stale / error");
  mr("cant-act", "refused:device", 124, "not permitted on this device");
  mr("read-only", "refused:read-only", 54, "read-only chat: no actions");

  const v = screen(out, "chat.card", "Chat card", `${REACH} → card`, A, `${W}KinWidgetView.tsx`);
  v(
    "missing",
    "failed:missing-card",
    161,
    "message's widgetId not in the chat's widgets: KIN_MISSING_CARD_TEXT",
  );
  v(
    "unknown",
    "card:unknown",
    169,
    "widget type this app does not know (newer host): fallback text, or nothing when no text",
  );
  v(
    "group",
    "card:group",
    "features/chats/widgets/KinCardGroup.tsx:50",
    "several cards from one turn grouped: KinCardGroup with expand",
  );
  v(
    "group-expanded",
    "card:group-open",
    "features/chats/widgets/KinCardGroup.tsx:98",
    "card group expanded: asked-by and detail lines",
  );
}
