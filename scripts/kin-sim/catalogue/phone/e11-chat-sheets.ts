import type { CatalogueEntry } from "../../types.ts";
import { A, O, LT, screen, loadFailedTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const C = "features/chats/components/";
  const R = "Chat";
  const ms = screen(
    out,
    "message-sheet",
    "Message actions (sheet)",
    `${R} → long-press a message`,
    A,
    `${C}KinMessageSheet.tsx`,
  );
  ms("plain", "sheet", 54, "message actions: Copy and the rest");
  ms("selecting", "sheet:select-text", 55, "Select text mode");
  ms(
    "react",
    "sheet:react",
    71,
    "reactions row when kin.messages.react permitted and message reactable",
  );
  ms("opens", "sheet:opens", 120, "message links to records: Open rows");
  ms("no-body", "sheet:no-copy", 137, "message without body (files only / deleted): no Copy");
  ms(
    "developer",
    "sheet:developer",
    156,
    "owner level with developer on: why row (kin.why.turns)",
    { roles: O },
  );

  const rc = screen(
    out,
    "receipt-sheet",
    "What this turn changed (sheet)",
    `${R} → reply footer`,
    A,
    `${C}KinTurnReceiptSheet.tsx`,
  );
  rc("rows", "many", 26, "turn changes listed with Undo when kin.lead.undoChange permitted");
  rc("refused", "refused:undo", 107, "Undo refused for a row: refusal line");
  rc("more", "many:more", 121, "more changes than shown: more line");
  rc("no-undo", "refused:read-only", 37, "kin.lead.undoChange not permitted: no Undo", {
    roles: LT,
  });

  const wk = screen(
    out,
    "working-sheet",
    "Who is working (sheet)",
    `${R} → working line`,
    A,
    `${C}KinWorkingSheet.tsx`,
  );
  wk("one", "streaming:working", 87, "one agent working: what it is doing, elapsed");
  wk("many", "streaming:many", 87, "several agents working");
  wk("elapsed", "streaming:timer", 154, "elapsed timer (kin.chat.working since)");
  wk("doing", "streaming:doing", 161, "doing line");
  wk("failed", "failed:turn", 166, "a turn failed: failure line");
  wk("open-elsewhere", "row:open", 157, "work in another chat: open link");
  wk("stoppable", "ready:stop", 189, "viewer may stop it: Stop");
  wk("stop-confirm", "dialog:confirm", 72, "Stop confirm");
  wk("stop-failed", "failed:stop", 63, "kin.lead.interrupt fails: alert");

  const wt = screen(
    out,
    "waiting-sheet",
    "Waiting to send (sheet)",
    `${R} → waiting line`,
    A,
    `${C}KinWaitingSheet.tsx`,
  );
  wt("one", "held:waiting", 17, "one message held to send after the reply");
  wt("many", "held:waiting", 96, "several held: Send all now / clear");
  wt("row-error", "failed:send", 57, "a held message failed to send");
  wt("folded", "fold:closed", 88, "long held list folded");

  const pn = screen(
    out,
    "pins",
    "Pinned in this chat (strip)",
    `${R} → pins strip`,
    A,
    `${C}KinChatPins.tsx`,
  );
  pn("one", "one", 134, "one pinned item");
  pn("large", "many", 151, "large text: stacked strip");
  pn("more", "many:more", 186, "more pins than fit: +N");
  pn("actions", "menu:pins", 206, "pins with actions (unpin, open)");
  pn("open-list", "sheet:pins", 274, "all pins list");
  pn("item-opens", "row:open", 295, "pin that opens a record / nothing to open");
  pn("last-unpinned", "empty", 112, "last pin removed: strip closes");

  const pr = screen(
    out,
    "presence",
    "Presence lines (who is here / working)",
    `${R} → above composer`,
    A,
    `${C}KinPresenceLine.tsx`,
  );
  pr("none", "empty", 89, "nobody working: nothing drawn");
  pr("working", "streaming:working", 171, "agent working with name");
  pr("timer", "streaming:timer", 197, "working timer");
  pr("stopping", "pending:stopping", 200, "stop requested: stopping state");

  const as = screen(
    out,
    "ask-sheet",
    "Question (sheet)",
    "notification / waiting → a question by id",
    A,
    `${C}KinAskSheet.tsx`,
  );
  loadFailedTable(as, "ask", 62, "kin.asks.get");
  as("loading", "loading", 65, "kin.asks.get loading");
  as("ready", "card:pending", 20, "the question card");

  const wa = screen(
    out,
    "waiting-ask",
    "Waiting: answer in place",
    "Waiting on you → a row",
    A,
    `${C}KinWaitingAsk.tsx`,
  );
  wa("status", "card:status", 59, "ask with a status line");
  wa("open", "card:pending", 84, "ask opened in place");
  wa("rereading", "loading", 147, "re-reading the ask after a stale answer");
  wa("problem", "failed:answer", 184, "answer fails");
  wa("cant-act", "refused:device", 105, "kin.widgets.act not permitted on this device");

  const it = screen(
    out,
    "intro",
    "Agent intro (empty chat)",
    `${R} with an agent, empty`,
    A,
    `${C}KinIntro.tsx`,
  );
  it("ready", "empty:first-run", 41, "intro: charter, sample prompts");
  it(
    "country-needed",
    "empty:first-run",
    53,
    "owner level and company country not set: country first line",
    { roles: O },
  );

  const pg = screen(out, "message-page", "Message drawn as a page", R, A, `${C}KinMessagePage.tsx`);
  pg("page", "message:page", 180, "long reply as page");
  pg("links", "message:links", 72, "linked text (records the reader may open)");

  const tb = screen(out, "chat.title", "Chat bar title", R, A, `${C}KinChatTitle.tsx`);
  tb("plain", "ready", 12, "title with avatar / agent face");

  const fs = screen(out, "scroll-to-end", "Scroll to end button", R, A, `${C}KinScrollToEnd.tsx`);
  fs("shown", "scrolled:up", 15, "scrolled away from the end");
}
