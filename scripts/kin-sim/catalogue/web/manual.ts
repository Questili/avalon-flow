import type { CatalogueEntry, Role, Surface } from "../../types.ts";

// Hand-read entries: chat screen states, feed rows, message variants, card kinds x statuses,
// attachments, connection states, desktop shell. Each source was read at the cited line.
const ALL: readonly Role[] = ["owner", "co-owner", "lead", "teammate"];
const OWN: readonly Role[] = ["owner", "co-owner"];
const OO: readonly Role[] = ["owner"];
const NOT_OWNER: readonly Role[] = ["co-owner", "lead", "teammate"];

const W = "apps/web/src/kin";
const CHAT = "/kin/$environmentId/$orgId/$chatId";
const out: CatalogueEntry[] = [];
const e = (
  id: string,
  screen: string,
  reach: string,
  state: string,
  roles: readonly Role[],
  source: string,
  cause: string,
  surface: Surface = "web",
) => out.push({ id, surface, screen, reach, state, roles, source, cause });

// ── Kin chat: whole-screen states (KinChatStateView, kinChatScreenState) ──
const cs = (s: string, line: number, cause: string, roles = ALL) =>
  e(`web.kin-chat.screen.${s}`, "Kin chat", CHAT, s, roles, `${W}/KinChatView.tsx:${line}`, cause);
cs(
  "loading",
  639,
  "kin.chat.subscribe has not delivered its first snapshot (pending/hung); kinChatScreenState → loading",
);
cs(
  "failed:orgs",
  358,
  "kin.orgs.list fails before the chat opens (state error, retry=orgs); Retry re-reads orgs",
);
cs(
  "failed:chat-stream",
  646,
  "kin.chat.subscribe fails before any snapshot (state error, retry=chat): Alert + Retry",
);
cs(
  "no-host",
  658,
  "no connected environment has a Kin host (kin.host.status absent / probe noHost); draws KinConnectServer",
  OO,
);
cs(
  "gone:left",
  660,
  "kin.chat.subscribe ends because the viewer left / was removed (kinChatGoneCopy 'left')",
);
cs(
  "gone:disabled",
  660,
  "kin.chat.subscribe fails KinChatError reason=disabled (Avalon Flow turned off on this server)",
);
cs("gone:limit", 660, "kin.chat.subscribe fails KinChatError reason=limit (too many chats open)");
cs("gone:not-found", 660, "kin.chat.subscribe fails KinChatError reason=not_found");
cs("gone:not-allowed", 660, "kin.chat.subscribe fails KinChatError reason=not_allowed");
cs(
  "offline",
  662,
  "the host is known unreachable before the chat loads (socket refused / offline fault): 'Avalon Flow is offline'",
);
cs(
  "unpaired",
  671,
  "route's environment is not paired with this device; Empty + Connect a server button",
);
cs(
  "unauthorized",
  664,
  "host probe answers EnvironmentAuthorizationError (signed out here); kinDeadEndCopy unauthorized",
);
cs("no-identity", 664, "host probe noIdentity: the viewer is not a person in this org yet");
cs(
  "stream-failed-over-cache",
  1261,
  "kin.chat.subscribe fails after the feed loaded: error Alert above the cached list",
);
cs(
  "stale:offline-saved",
  1231,
  "connection dropped with a saved feed (kinStaleNotice offline): 'Offline. Updated at …'",
);
cs(
  "stale:reconnecting-updating",
  1231,
  "socket reconnected, feed not live yet (kinStaleNotice connected && !live): 'Updating. …'",
);
cs(
  "intro:first-message",
  1244,
  "an agent chat with no messages yet (showIntro): KinIntro with the agent's charter and starters",
);
cs(
  "composer-notice",
  1714,
  "the composer refuses to send: hint, attachment refusal, or the host's refusal of the last send (kin.messages.send fails)",
);

// ── Chat kinds ──
for (const [k, roles, why] of [
  ["direct-agent", ALL, "chat kind direct with an agent"],
  ["direct-person", ALL, "chat kind direct between two people (kin.chats.withPerson)"],
  ["team-group", OWN, "chat kind team_group (the Team room / company chat)"],
  ["project-group", ALL, "chat kind project_group (a project's group with its lead)"],
  ["router", ALL, "chat kind router (the agent everyone can chat with)"],
] as const)
  e(
    `web.kin-chat.kind.${k}`,
    "Kin chat",
    CHAT,
    `kind:${k}`,
    roles,
    `${W}/KinChatView.tsx:1140`,
    `${why}; kin.chat.subscribe snapshot carries KinChat.kind`,
  );

// ── Feed rows (KinChatView render switch) ──
const row = (s: string, line: number, cause: string, file = "KinChatView.tsx", roles = ALL) =>
  e(`web.kin-chat.row.${s}`, "Kin chat › feed rows", CHAT, s, roles, `${W}/${file}:${line}`, cause);
row("message", 1140, "a KinMessage item on kin.chat.subscribe / kin.chat.history");
row(
  "reply-footer",
  1142,
  "an agent reply's footer row (buttons under a reply, kinChatFeed footer)",
);
row("cards-group", 1153, "several widget messages from one wake-up grouped (kinGroupCardRows)");
row("system:plain", 1155, "a system message without widget/attachments/brief: muted centred line");
row(
  "system:retry",
  756,
  "a system notice that a reply failed, with Retry (client resends the last text)",
  "KinMessageRows.tsx",
);
row("system:no-agent", 1160, "system notice id starting NO_AGENT_NOTICE: heading + Open agents");
row("system:open-target", 1162, "system notice carrying an open target (kinNoticeOpen)");
row(
  "system:discussion-link",
  737,
  "system notice with discussionId while a Team room exists",
  "KinMessageRows.tsx",
  OWN,
);
row("fold:collapsed", 1182, "a run of agent progress rows folded (fold row, closed)");
row("fold:open", 919, "fold row toggled open", "KinMessageRows.tsx");
row(
  "relay:sent-by-agent",
  840,
  "message.relay.kind=sent_by from another agent: 'Sent by <agent>'",
  "KinMessageRows.tsx",
);
row(
  "relay:reply-from",
  832,
  "message.relay.kind=reply_from: callout naming who replied",
  "KinMessageRows.tsx",
);
row(
  "relay:via-person",
  770,
  "relay with personId: 'Sent by <person>, via <agent>'",
  "KinMessageRows.tsx",
);
row(
  "relay:discussion-outcome",
  814,
  "relay row carrying a discussionId (Team-room outcome link)",
  "KinMessageRows.tsx",
  OWN,
);
row(
  "relay:page-shape",
  887,
  "relay body shaped like a page (kinPageShape === page)",
  "KinMessageRows.tsx",
);
row("day-divider", 1217, "messages cross a local day or a long gap");
row("draft:held", 1219, "a held draft (KinHeldDraft) from the agent awaiting the viewer");
for (const [s, cause] of [
  ["sending", "outbox entry posted, kin.messages.send in flight (kinPendingStatus sending)"],
  ["waiting-for-connection", "outbox entry while the socket is down (kinPendingStatus waiting)"],
  [
    "not-sent-yet",
    "outbox entry past its stuck time without an answer (kinPendingStatus stuck): 'Not sent yet'",
  ],
  ["failed", "kin.messages.send refused (outbox state failed): red text, Edit and Discard"],
  ["with-attachments", "outbox entry carrying files still uploading / held"],
] as const)
  row(
    `pending:${s}`,
    s === "failed" ? 1028 : s === "with-attachments" ? 968 : 998,
    cause,
    "KinMessageRows.tsx",
  );

// ── Message variants (KinMessageRow) ──
const msg = (s: string, line: number, cause: string, roles = ALL) =>
  e(
    `web.kin-chat.message.${s}`,
    "Kin chat › message",
    CHAT,
    s,
    roles,
    `${W}/KinMessageRows.tsx:${line}`,
    cause,
  );
msg("own-text", 191, "message from the viewer (author human = viewer, kind text)");
msg("person-text", 191, "message from another person");
msg("agent-text", 191, "message from an agent (author agent)");
msg("continues-same-author", 191, "consecutive messages by the same author (no author line)");
msg("withdrawn", 226, "message.withdrawn set (agent took it back): one line with the reason");
msg(
  "withdrawn:show-what-it-said",
  230,
  "withdrawn message with `said` (sent only to owner level): Show what it said",
  OWN,
);
msg("deleted", 235, "message.status = deleted (older host or deleted)");
msg("suggested", 236, "message.status = suggested");
msg("dismissed", 236, "message.status = dismissed");
msg(
  "progress-update",
  238,
  "agent message with progress=true during a running turn: muted, no fill",
);
msg("edited", 252, "message.editedAt set: 'edited' mark");
msg("with-embeds", 346, "message.embeds: host-drawn figures (KinEmbedView)");
msg("ask-ref:open", 390, "message.askRef without ended: pointer to an open question");
for (const end of ["answered", "withdrawn", "replaced", "expired", "moot", "moot-stale"])
  msg(
    `ask-ref:${end}`,
    390,
    `message.askRef.ended.ending=${end.replace("-stale", "")}${end === "moot-stale" ? " with stale=true" : ""}`,
  );
msg("reactions", 411, "kin.chat.subscribe reactions on the message (kin.messages.react)");
msg(
  "reactions:none-allowed",
  205,
  "privileged card (approval/deferral): host refuses reactions; no react control",
);
msg(
  "turn-receipt",
  474,
  "message.turnChanges set: 'Changed W-25 and W-26' receipt (KinTurnReceipt)",
);
msg("brief", 191, "message.form = brief (check-in or weekly brief) drawn as a page");
msg("intent:question", 191, "agent message intent=question");
msg("intent:decision", 191, "agent message intent=decision");
msg("intent:objection", 191, "agent message intent=objection");
msg("intent:evidence", 191, "agent message intent=evidence");
msg("reply-to", 191, "message.replyTo set: quoted parent");
msg("mentions", 191, "message.mentions non-empty: @names");
msg("links", 191, "message.links: names the reader may open, drawn as links (KinMessagePage)");
msg("refs", 191, "message.refs: points at a task/client/project/doc/entry");
msg("file-chips", 191, "message.files: file chips as this reader may see them");
msg("file-chip:hidden", 191, "a fileRef the reader may not open: chip without link");
msg("when", 191, "message.when: names a time (rendered in the reader's zone)");
msg("lapsed-question", 191, "message.lapsedQuestion: a question nobody answered by its day");
msg("discussion-open", 191, "message.discussionOpen=true in the Team room", OWN);
msg("discussion-closed", 191, "message.discussionOpen=false", OWN);
msg("held-for", 201, "message held for someone (heldFor) while a card waits");
msg("origin", 191, "message.origin: a person's words Kin passed on");
msg("huge-body", 191, "very long body / many lines (synthetic profile huge)");
msg("rtl-body", 191, "right-to-left text body (synthetic profile rtl)");

// ── Attachments ──
const att = (s: string, line: number, cause: string, file = "KinMessageAttachments.tsx") =>
  e(
    `web.kin-chat.attachment.${s}`,
    "Kin chat › attachments",
    CHAT,
    s,
    ALL,
    `${W}/${file}:${line}`,
    cause,
  );
att(
  "image:one",
  20,
  "KinAttachment image (ChatImageAttachment) on a message; bytes via signed asset URL (assets.createUrl)",
);
att("image:many", 20, "several images on one message (grid)");
att("image:loading", 20, "asset URL not yet signed / image loading");
att("image:failed", 20, "assets.createUrl fails or image 404: broken preview");
att("file:pdf", 20, "KinAttachment file with PDF media type");
att("file:document", 20, "KinAttachment file (doc, sheet, other)");
att("file:huge-name", 20, "file with a very long name (truncation)");
att(
  "composer:uploading",
  155,
  "composer files uploading (attachments.createUploadUrl)",
  "KinComposerAttachments.tsx",
);
att(
  "composer:upload-failed",
  122,
  "an attachment upload fails (attachments.createUploadUrl / upload): 'did not upload. Retry it or remove it.'",
  "KinComposerAttachments.tsx",
);
att(
  "composer:photos-shrinking",
  5,
  "photos re-encoding before upload: quiet status line",
  "KinComposerNotice.tsx",
);

// ── Card kinds × statuses (KinCard switch, KinCards.tsx) ──
const CARD = (
  kind: string,
  state: string,
  line: number,
  cause: string,
  roles = ALL,
  file = "KinCards.tsx",
) =>
  e(
    `web.kin-chat.card.${kind}.${state}`,
    `Kin chat › card: ${kind}`,
    CHAT,
    `card:${kind}:${state}`,
    roles,
    `${W}/${file}:${line}`,
    cause,
  );
const cardKinds = [
  ["task", 273, OWN],
  ["deferral", 275, ALL],
  ["choice", 277, ALL],
  ["country", 289, OWN],
  ["chart", 291, ALL],
  ["visual", 297, ALL],
  ["digest", 303, ALL],
  ["memory_changes", 305, OWN],
  ["approval", 307, OWN],
  ["doc", 309, ALL],
  ["statement_review", 319, OWN],
  ["statement_password", 321, OWN],
  ["bill_batch", 325, OWN],
  ["money_in_check", 333, OWN],
  ["social_week", 335, OWN],
  ["social_pack", 337, OWN],
  ["host_trouble", 339, OWN],
  ["mail_rule", 341, OWN],
  ["missing", 351, ALL],
  ["unknown", 357, ALL],
] as const;
for (const [k, line, roles] of cardKinds)
  CARD(
    k,
    "shown",
    line,
    `a message whose widget (kin.chat.subscribe widgets) presents as ${k} (kinCardView)`,
    roles,
  );
CARD(
  "unknown",
  "empty-text",
  357,
  "widget type this client doesn't know and no text: nothing drawn",
);
CARD(
  "missing",
  "widget-not-delivered",
  351,
  "message.widgetId set but the widget isn't in the stream: 'card missing' text",
);
for (const [s, label] of [
  ["working", "Working"],
  ["waiting", "Waiting"],
  ["needs_decision", "Needs your decision"],
  ["blocked", "Blocked"],
  ["done", "Done"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
] as const)
  CARD("task", s, 373, `task card status ${s} ('${label}', kinCardPresentation.ts:123-129)`, OWN);
for (const s of ["open", "answered", "expired", "dismissed"])
  CARD(
    "choice",
    s,
    724,
    `choice card phase ${s} (kinChoicePhase: closedAt / expiresAt / answer in widget state)`,
  );
CARD("choice", "tap-pending", 878, "kin.widgets.act in flight after a tap");
CARD(
  "choice",
  "tap-failed",
  881,
  "kin.widgets.act fails (KinChatError widget_changed / not_allowed / unavailable …): CardNotice error",
);
CARD(
  "choice",
  "stale-changed",
  218,
  "kin.widgets.act fails widget_changed: notice kind stale, card re-read (KIN_CARD_REREAD_COPY.settled)",
);
CARD(
  "choice",
  "asker-only-refusal",
  218,
  "someone other than the asked person taps: KIN_ASKER_ONLY_REFUSAL notice",
);
CARD(
  "choice",
  "ended-question-line",
  1246,
  "an ask that ended shows only its question (KinAskEndedQuestion)",
);
CARD(
  "choice",
  "blocks",
  737,
  "ask card built from blocks (text, figure, table, file, value, words, attach inputs)",
);
CARD(
  "choice",
  "draft-preview-folded",
  1647,
  "choice carrying a draft longer than the fold: preview + Show all",
);
CARD("choice", "image", 1695, "choice carrying an image");
CARD("choice", "open-link", 1618, "choice offering an Open link to a record");
CARD("send", "shown", 1458, "send card (mail or calendar event to confirm)", OWN);
CARD(
  "send",
  "sending",
  1458,
  "outcome tone pending 'Sending…' after Confirm (kin.widgets.act in flight)",
  OWN,
);
CARD("send", "sent", 1458, "outcome ok 'Sent' / 'Saved and invitations sent'", OWN);
CARD("send", "failed", 1458, "outcome error: kin.widgets.act fails; host's words", OWN);
CARD(
  "send",
  "may-have-gone",
  1408,
  "KinChatError mayHaveGone: an earlier try may have gone; Confirm needs a tick",
  OWN,
);
CARD("send", "editing", 1267, "Edit opens the mail editor (KinSendEditor)", OWN);
CARD("send", "editing:saving", 1267, "editor Save in flight", OWN);
CARD(
  "send",
  "editing:closed-under-you",
  1267,
  "card closed while editing: KIN_SEND_EDIT_COPY.closed",
  OWN,
);
CARD("send", "edited-by-person", 1495, "send view edited: who saved the words", OWN);
CARD("send", "from-choices", 1495, "several From addresses offered before Confirm", OWN);
CARD("send", "no-bank-warning", 1495, "attached invoice lacks bank details (noBank)", OWN);
CARD("send", "reply-thread", 1495, "a reply: the thread as it stands", OWN);
CARD("send", "body-folds", 1495, "long mail body folded under Read the whole email", OWN);
for (const s of ["asked", "confirmed", "heads_up", "started", "closed"])
  CARD("deferral", s, 1731, `deferral (come back later) phase ${s} (kinDeferralPresentation)`);
CARD("deferral", "countdown", 1912, "deferral with a due/start countdown line");
CARD("deferral", "notice:sent", 218, "change sent notice");
CARD("deferral", "notice:stale", 218, "KIN_STALE_CARD_TEXT / KIN_UNDO_TOO_LATE_TEXT");
CARD("deferral", "notice:error", 218, "kin.widgets.act fails: kinFailureText");
for (const s of [
  "awaiting_approval",
  "approved",
  "executing",
  "succeeded",
  "failed",
  "interrupted",
  "rejected",
  "expired",
  "voided",
  "cancelled",
])
  CARD(
    "approval",
    s,
    2002,
    `approval card for a pending action in state ${s} (KinPendingActionState; kin.approvals.get)`,
    OWN,
  );
CARD("approval", "approve-on-phone", 2002, "approval needs a phone key (approve on phone)", OWN);
for (const [s, l] of [
  ["proposed", "Waiting for Confirm"],
  ["scheduling", "Scheduling…"],
  ["scheduled", "Scheduled"],
  ["undoing", "Cancelling…"],
  ["posted", "Posted"],
  ["removed", "Removed"],
  ["failed", "Failed"],
] as const)
  CARD(
    "social_week",
    `post:${s}`,
    247,
    `a post in the week's card has status ${s} ('${l}', kinSocial.ts:319-326)`,
    OWN,
    "KinSocialCards.tsx",
  );
CARD(
  "social_week",
  "account:needs-new-key",
  182,
  "social account group problem: 'Needs a new key' (kin.social.list)",
  OWN,
  "KinSocialCards.tsx",
);
CARD(
  "social_week",
  "account:connected",
  182,
  "social account connected",
  OWN,
  "KinSocialCards.tsx",
);
for (const s of ["choosing", "uploading", "adding"])
  CARD("bill_batch", s, 584, `bill batch phase ${s} (kinBills.ts:859)`, OWN);
CARD("bill_batch", "needs-you-and-rest", 584, "batch rows split into Needs you / The rest", OWN);
CARD("doc", "read-only", 432, "doc card in a chat the viewer may only read: no Send to", ALL);
CARD("doc", "teammate-view", 432, "doc card for a non-owner-level viewer", ["lead", "teammate"]);
CARD("memory_changes", "undo", 1924, "memory changes card with Undo (kin.memory.* undo)", OWN);
CARD("mail_rule", "read-only", 1827, "mail rule card read-only for this viewer", OWN);
CARD("digest", "routine-next-run", 655, "digest/routine card with next run countdown", ALL);
CARD("money_in_check", "covers", 689, "money in against the bank: what it covers", OWN);
CARD("statement_review", "review", 163, "statement review rows", OWN, "KinStatementCards.tsx");
CARD(
  "statement_password",
  "asks-password",
  498,
  "statement PDF needs a password",
  OWN,
  "KinStatementCards.tsx",
);
CARD(
  "host_trouble",
  "shown",
  41,
  "host trouble card (kin.host.status shows a failing area)",
  OWN,
  "KinHostTroubleCard.tsx",
);
CARD(
  "country",
  "first-answer-closes-all",
  25,
  "the first answer closes every copy of the country card",
  OWN,
  "KinCountryCard.tsx",
);
CARD("visual", "unsafe-svg", 58, "saving an SVG refused as unsafe: toast", ALL, "KinVisual.tsx");

// ── Connection / app-wide ──
const conn = (s: string, src: string, cause: string, roles = ALL, screen = "Connection status") =>
  e(`web.connection.${s}`, screen, "any route", s, roles, src, cause);
conn("dot:connected", "apps/web/src/components/ConnectionStatusDot.tsx:8", "socket open");
conn(
  "dot:connecting",
  "apps/web/src/components/ConnectionStatusDot.tsx:10",
  "first connection attempt in progress (slow upgrade fault)",
);
conn(
  "dot:reconnecting",
  "apps/web/src/components/ConnectionStatusDot.tsx:11",
  "socket dropped, retrying (drop fault)",
);
conn(
  "dot:error",
  "apps/web/src/components/ConnectionStatusDot.tsx:13",
  "connection failed (offline fault for longer than retries)",
);
conn(
  "browser-offline",
  "apps/web/src/connection/platform.ts:79",
  "navigator.onLine false (browser offline event)",
);
conn(
  "kin-settings:connecting",
  `${W}/KinSettingsView.tsx:215`,
  "Kin settings while link connecting or host probe pending",
);
conn(
  "kin-settings:offline",
  `${W}/KinSettingsView.tsx:217`,
  "Kin settings while link offline: KIN_OFFLINE_PAGE",
);
conn(
  "kin-chat-list:error",
  `${W}/KinChatList.tsx:128`,
  "kin.chats.subscribe fails: error Alert",
  ALL,
  "Chat list (Kin sidebar)",
);
conn(
  "kin-chat-list:offline",
  `${W}/KinChatList.tsx:145`,
  "host unreachable: offline copy",
  ALL,
  "Chat list (Kin sidebar)",
);
for (const t of ["noHost", "unpaired", "unauthorized", "noIdentity"])
  conn(
    `kin-chat-list:${t}`,
    `${W}/KinChatList.tsx:145`,
    `kinDeadEndCopy(${t}) on the chat list`,
    t === "noHost" ? OO : ALL,
    "Chat list (Kin sidebar)",
  );

// ── KinLoadFailed / KinGateView shared drawing (KinWorkParts.tsx) ──
const parts = (s: string, line: number, cause: string) =>
  e(
    `web.kin-work-parts.${s}`,
    "Work shared parts (notices, load failed)",
    "every Kin place page",
    s,
    ALL,
    `${W}/KinWorkParts.tsx:${line}`,
    cause,
  );
parts("load-failed:gone-info", 208, "a read fails KinChatError not_found: info Alert, no Retry");
parts(
  "load-failed:error-retry",
  211,
  "a read fails offline/busy (non-chat error, unavailable, disabled): error Alert + Try again",
);
parts("gate:refused", 228, "a gated page's access read refuses (not_allowed)");
parts("gate:offline", 229, "a gated page before its reads while offline: KIN_OFFLINE_PAGE");
parts("gate:failed", 230, "a gated page's access read fails (KinGateFailed)");
parts("gate:loading", 231, "a gated page waiting for kin access (skeleton rows)");

// ── Desktop shell ──
const D = "apps/desktop/src";
const desk = (id: string, screen: string, state: string, src: string, cause: string, roles = OO) =>
  e(`desktop.${id}`, screen, "desktop app", state, roles, src, cause, "desktop");
desk(
  "menu.app",
  "Application menu",
  "menu:app (About, Check for Updates, Settings, Hide, Quit)",
  `${D}/window/DesktopApplicationMenu.ts:230`,
  "always on macOS",
);
desk(
  "menu.file",
  "Application menu",
  "menu:File",
  `${D}/window/DesktopApplicationMenu.ts:260`,
  "always",
);
desk(
  "menu.file.close-devtools",
  "Application menu",
  "menu:File with Close Developer Tools",
  `${D}/window/DesktopApplicationMenu.ts:273`,
  "dev tools focused",
);
desk(
  "menu.edit",
  "Application menu",
  "menu:Edit (Undo…Select All, Paste as Text, Speech)",
  `${D}/window/DesktopApplicationMenu.ts:296`,
  "always",
);
desk(
  "menu.view",
  "Application menu",
  "menu:View (Reload, Zoom, Full Screen, Dev Tools)",
  `${D}/window/DesktopApplicationMenu.ts:327`,
  "always",
);
desk(
  "menu.window",
  "Application menu",
  "menu:Window",
  `${D}/window/DesktopApplicationMenu.ts:391`,
  "always",
);
desk(
  "menu.help",
  "Application menu",
  "menu:Help (Check for Updates)",
  `${D}/window/DesktopApplicationMenu.ts:408`,
  "always",
);
desk(
  "update.up-to-date",
  "Update dialogs",
  "dialog:You're up to date!",
  `${D}/window/DesktopApplicationMenu.ts:84`,
  "manual check finds nothing (update machine up-to-date)",
);
desk(
  "update.available",
  "Update dialogs",
  "dialog:Update available",
  `${D}/window/DesktopApplicationMenu.ts:93`,
  "update feed has a newer build",
);
desk(
  "update.downloading",
  "Update dialogs",
  "dialog:Update downloading",
  `${D}/window/DesktopApplicationMenu.ts:107`,
  "status downloading",
);
desk(
  "update.ready",
  "Update dialogs",
  "dialog:Update ready",
  `${D}/window/DesktopApplicationMenu.ts:118`,
  "status downloaded",
);
desk(
  "update.failed",
  "Update dialogs",
  "dialog:Update check failed",
  `${D}/window/DesktopApplicationMenu.ts:132`,
  "update check errors (feed unreachable)",
);
desk(
  "update.unavailable",
  "Update dialogs",
  "dialog:Updates unavailable",
  `${D}/window/DesktopApplicationMenu.ts:155`,
  "updates disabled for this build (Avalon Flow publishes none)",
);
for (const [s, l] of [
  ["disabled", 33],
  ["checking", 58],
  ["available", 110],
  ["downloading", 160],
  ["downloaded", 78],
  ["error", 89],
  ["up-to-date", 142],
] as const)
  desk(
    `update.machine.${s}`,
    "Update state (renderer toast / settings)",
    `update:${s}`,
    `${D}/updates/updateMachine.ts:${l}`,
    `update machine status ${s}, shown by desktopUpdate.toast and Settings › About`,
  );
desk(
  "context-menu.text",
  "Window context menu",
  "menu:spelling suggestions / No suggestions",
  `${D}/window/DesktopWindow.ts:711`,
  "right-click on a misspelled word",
  ALL,
);
desk(
  "context-menu.link",
  "Window context menu",
  "menu:Copy Link / Copy Email Address",
  `${D}/window/DesktopWindow.ts:726`,
  "right-click on a link",
  ALL,
);
desk(
  "context-menu.image",
  "Window context menu",
  "menu:Copy Image",
  `${D}/window/DesktopWindow.ts:750`,
  "right-click on an image",
  ALL,
);
desk(
  "context-menu.edit",
  "Window context menu",
  "menu:Cut/Copy/Paste/Select All",
  `${D}/window/DesktopWindow.ts:766`,
  "right-click in an editable field",
  ALL,
);
desk(
  "splash",
  "Splash window",
  "loading:splash",
  `${D}/window/DesktopWindow.ts:1213`,
  "backend not ready yet (server start pending)",
);
desk(
  "startup-recovery",
  "Startup recovery",
  "failed:could-not-start",
  `${D}/app/DesktopStartupRecovery.ts:289`,
  "the local server fails to start repeatedly",
);
desk(
  "backend.error-box",
  "Backend error box",
  "failed:backend",
  `${D}/backend/DesktopBackendPool.ts:219`,
  "backend process exits / cannot spawn",
);
desk(
  "app.error-box",
  "App error box",
  "failed:app-start",
  `${D}/app/DesktopApp.ts:153`,
  "fatal start error",
);
desk(
  "quit-hold",
  "Quit hold overlay",
  "held:quit-while-working",
  "apps/web/src/components/QuitHoldOverlay.tsx:52",
  "quit while agents run (QuitHold)",
);
desk(
  "preview.open-external",
  "Browser preview",
  "dialog:Open this link?",
  `${D}/preview/BrowserSession.ts:431`,
  "preview page opens a non-http protocol",
);
desk(
  "preview.untrusted-cert",
  "Browser preview",
  "dialog:untrusted certificate",
  `${D}/preview/BrowserSession.ts:567`,
  "preview page with invalid TLS cert",
);
desk(
  "preview.passkey",
  "Browser preview",
  "dialog:Choose a passkey",
  `${D}/preview/Passkeys.ts:72`,
  "page asks WebAuthn",
);
const KS = (
  id: string,
  state: string,
  line: number,
  cause: string,
  file = "kin/kinShellPages.ts",
) =>
  desk(
    `kin-shell.${id}`,
    "Avalon Flow desktop shell (teammate)",
    state,
    `${D}/${file}:${line}`,
    cause,
    NOT_OWNER,
  );
KS("join", "page:join", 5, "teammate desktop without a team yet: paste a join link");
desk(
  "kin-shell.owner-joined",
  "Avalon Flow desktop shell",
  "page:owner-connected",
  `${D}/kin/KinShell.ts:347`,
  "The seeded owner redeems a browser pairing link in the shell",
  ["owner"],
);
KS(
  "deep-link",
  "dialog:outside-device-link",
  42,
  "OS handoff opens a device link",
  "kin/KinOsLinks.ts",
);
KS("join.not-a-link", "failed:not-a-link", 14, "pasted text isn't a join link");
KS("join.spent", "failed:link-spent", 15, "join link used or expired (host refuses)");
KS("join.limit", "refused:device-limit", 16, "host refuses: KIN_DEVICE_LIMIT devices already");
KS("join.signed-out", "notice:signed-out", 18, "session revoked: paste a new link");
KS("join.ambiguous", "failed:ambiguous", 20, "pasted text has several links");
KS("join.redirected", "failed:redirected", 21, "link redirected elsewhere");
KS("join.try-again", "failed:unreachable-on-join", 23, "host unreachable while joining");
KS(
  "join.can-go-back",
  "join:can-go-back",
  9,
  "after a failed link, the previous host is still there",
);
KS("unreachable", "page:unreachable", 151, "team host unreachable (offline fault)");
KS("unreachable.still", "page:unreachable:still", 19, "retry still can't reach");
KS("stopped", "page:stopped", 173, "the team page crashed/reloaded repeatedly");
KS("back-on-team", "toast:reconnected", 24, "reconnected to the team host, still signed in");
KS("switch-team", "dialog:Join a different team?", 56, "a join link for another host");
KS("sign-in-again", "dialog:Sign In Again", 75, "outside link for the host already signed in");
KS("sign-out", "dialog:Sign out?", 26, "menu Sign Out…");
KS("sign-out.clear-failed", "failed:sign-out-clear", 29, "sign out could not clear stored data");
KS("switch.clear-failed", "failed:switch-clear", 32, "switch team could not clear old data");
KS(
  "menu",
  "menu:Kin shell (Use a Different Link…, Sign Out…, View, Open in browser)",
  21,
  "always",
  "kin/KinShellMenu.ts",
);
KS(
  "open-external",
  "dialog:Open this address in your browser?",
  398,
  "a link to outside the team host",
  "kin/KinShell.ts",
);
desk(
  "kin.desktop-notice",
  "Desktop notices for Kin",
  "notification:new message / card",
  "apps/web/src/kin/KinDesktopAlerts.tsx:18",
  "kin.push.desktopNotices on; window not in front; a message or card arrives",
  ALL,
);

export const MANUAL = out;
