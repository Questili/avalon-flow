// The phone's Avalon navigation on iOS and Android, checked with TLA-ts: the root stack, a chat's own
// sheets, inline cards (`widgets/AvalonChoiceCard.tsx`), composer, and Back, a session end, a shell
// reset or a lost chat while they are open. Two scenarios, chosen at the start so their states add:
// touch and teardown. Paths are under apps/mobile/src/features/chats/ unless named.

// Every push needs the chat on top, so the stack is Home, then Settings or a chat, then at most one
// details sheet over it: `settings`, `chat` and `above`. `routes()` names them as routes.tsx does.
// `avalonStackWithoutChat` is copied: importing it makes CI install Expo for its tsconfig.
type Scenario = "touch" | "teardown";
type Platform = "ios" | "android";
type Env = "A" | "B";
type ChatId = "c1" | "c2";
type Msg = "m1" | "m2";
type Card = "k1" | "k2";
type CardState = "open" | "dismissed" | "settled";
type Above = "none" | "AvalonGroup" | "AvalonLead";
type Route = {
  name: "Home" | "AvalonChat" | "AvalonGroup" | "AvalonLead" | "SettingsAvalon";
  params?: { chatId: ChatId; environmentId: Env };
};

// Two chats in a row show a reply or inline card edit can't follow the person into the next one.
const MAX_OPENS = 2;
// One thing done elsewhere per run (a deletion, a card settled remotely, a session end, a reset, a loss).
const MAX_OUTSIDE = 1;
// c1 (on host A) holds m1 and inline card k1; c2 (on host B) holds m2 and inline card k2.
const CHAT_OF: Record<Msg, ChatId> = { m1: "c1", m2: "c2" };
const CARD_CHAT: Record<Card, ChatId> = { k1: "c1", k2: "c2" };
const HOST_OF: Record<ChatId, Env> = { c1: "A", c2: "B" };

// oxlint-disable-next-line no-unassigned-vars -- TLA-ts starts an unassigned `let` at every value.
let scenario!: Scenario;

let settings = false;
let chat: ChatId | "none" = "none";
let above: Above = "none";
let backgrounded = false;
let opens = 0;
let outside = 0;
let ended: Record<Env, boolean> = { A: false, B: false };
// Ghost: a lost chat's reset left something other than the list behind.
let orphaned = false;

// Mounted chat screen state: AvalonChatScreen.tsx (`previewFile`, `actions`, `receiptFor`),
// composer (useAvalonComposerState.ts), and inline cards (AvalonChoiceCard.tsx, avalonChoicePresentation.ts).
// Keyed by `${environmentId}:${chatId}` so all screen state unmounts cleanly with the route.
let actionsFor: Msg | "none" = "none";
let receiptFor: Msg | "none" = "none";
let preview = false;
let confirmFor: Card | "none" = "none";
let editingCard: Card | "none" = "none";
// The composer: empty, words typed, or answering a message (with or without words).
let composer: Msg | "empty" | "draft" = "empty";

let deleted: Record<Msg, boolean> = { m1: false, m2: false };
let cardState: Record<Card, CardState> = { k1: "open", k2: "open" };

const sheetsOpen = () =>
  (actionsFor !== "none" ? 1 : 0) +
  (receiptFor !== "none" ? 1 : 0) +
  (preview ? 1 : 0) +
  (confirmFor !== "none" ? 1 : 0);
const onChat = () => chat !== "none" && above === "none";
// A presented sheet or alert takes every touch beneath it (AvalonPlainSheet.tsx `accessibilityViewIsModal`,
// react-native-screens FormSheet; FilePreviewModal; Alert).
const touchable = () => !backgrounded && onChat() && sheetsOpen() === 0;
const inChat = (m: Msg) => chat === CHAT_OF[m];
const cardInChat = (card: Card) => chat === CARD_CHAT[card];

const routes = (): Array<Route> => {
  if (settings) return [{ name: "Home" }, { name: "SettingsAvalon" }];
  if (chat === "none") return [{ name: "Home" }];
  const params = { chatId: chat, environmentId: HOST_OF[chat] };
  const shown: Array<Route> = [{ name: "Home" }, { name: "AvalonChat", params }];
  return above === "none" ? shown : [...shown, { name: above, params }];
};

/** state/avalonChatStack.ts, verbatim but for the route type. */
const CHAT_SCREENS = new Set(["AvalonChat", "AvalonGroup", "AvalonGroupForm"]);
const avalonStackWithoutChat = (
  state: { readonly routes: ReadonlyArray<Route> },
  chatId: string,
  listRoute: "Home" | "AvalonChats",
) => {
  const kept = state.routes.filter(
    (route) => !(CHAT_SCREENS.has(route.name) && route.params?.chatId === chatId),
  );
  const list = kept.findLastIndex((route) => route.name === listRoute);
  const routes = list < 0 ? [...kept, { name: listRoute }] : kept.slice(0, list + 1);
  return { ...state, index: routes.length - 1, routes };
};

const unmountChat = () => {
  chat = "none";
  above = "none";
  actionsFor = "none";
  receiptFor = "none";
  preview = false;
  confirmFor = "none";
  editingCard = "none";
  composer = "empty";
};

// ── Navigation ─────────────────────────────────────────────────────────────────────────────

/** From the list, a chat on its host; a fresh screen keyed to that chat. */
export const openChat = (id: ChatId) => {
  if (backgrounded || settings || chat !== "none" || opens >= MAX_OPENS || ended[HOST_OF[id]])
    return;
  opens += 1;
  chat = id;
};

/** The app bar opens the agent's or group's details, a sheet route (routes.tsx). */
export const openDetails = (sheet: "AvalonGroup" | "AvalonLead") => {
  if (!touchable()) return;
  above = sheet;
};

/** Settings from the list. */
export const openSettings = () => {
  if (backgrounded || settings || chat !== "none") return;
  settings = true;
};

/**
 * Back: Android's button or iOS's edge swipe and swipe-down. A presented sheet closes first (its
 * `onNativeDismiss`); a native alert ignores Back (React Native's Alert is not cancelable on
 * Android by default); then the top route pops; at the root Android leaves the app, iOS has none.
 * One run offers both platforms' Back, a superset of either phone.
 */
export const back = (platform: Platform) => {
  if (backgrounded || confirmFor !== "none") return;
  if (actionsFor !== "none") actionsFor = "none";
  else if (receiptFor !== "none") receiptFor = "none";
  else if (preview) preview = false;
  else if (above !== "none") above = "none";
  else if (chat !== "none") unmountChat();
  else if (settings) settings = false;
  else if (platform === "android") backgrounded = true;
};

/** Back to the app (Android's root Back only sent it to the background). */
export const resume = () => {
  if (!backgrounded) return;
  backgrounded = false;
};

// ── The chat's sheets & inline cards ───────────────────────────────────────────────────────

/** Long-press opens the message's actions (AvalonChatScreen.tsx). */
export const longPress = (m: Msg) => {
  if (!touchable() || !inChat(m) || deleted[m]) return;
  actionsFor = m;
};

/** A turn's receipt (AvalonChatScreen.tsx). */
export const openReceipt = (m: Msg) => {
  if (!touchable() || !inChat(m)) return;
  receiptFor = m;
};

/** An attachment's preview (AvalonChatScreen.tsx). */
export const openPreview = () => {
  if (!touchable()) return;
  preview = true;
};

/** Inline card edit on an open card in the current chat (`widgets/AvalonChoiceCard.tsx`). */
export const startInlineCardEdit = (card: Card) => {
  if (!touchable() || !cardInChat(card) || cardState[card] !== "open" || editingCard === card)
    return;
  editingCard = card;
};

/** Discard inline card edit (`avalonChoicePresentation.ts` `discardEdit`). */
export const discardInlineCardEdit = () => {
  if (!touchable() || editingCard === "none") return;
  editingCard = "none";
};

/** Dismiss an open inline card in the current chat (`avalonChoicePresentation.ts` `dismiss`). */
export const dismissInlineCard = (card: Card) => {
  if (!touchable() || !cardInChat(card) || cardState[card] !== "open") return;
  cardState[card] = "dismissed";
  if (editingCard === card) editingCard = "none";
};

/** Undo dismissal on a dismissed inline card in the current chat. */
export const undismissInlineCard = (card: Card) => {
  if (!touchable() || !cardInChat(card) || cardState[card] !== "dismissed") return;
  cardState[card] = "open";
};

/** A confirm alert (apps/mobile/src/components/ui/Dialog.tsx), from an open inline card. */
export const askConfirm = (card: Card) => {
  if (!touchable() || !cardInChat(card) || cardState[card] !== "open") return;
  confirmFor = card;
};

/** The alert's buttons: Confirm settles the open card (if not already settled remotely), Cancel leaves it. */
export const answerConfirm = (yes: boolean) => {
  if (confirmFor === "none") return;
  const target = confirmFor;
  confirmFor = "none";
  if (yes && cardState[target] === "open") {
    cardState[target] = "settled";
    if (editingCard === target) editingCard = "none";
  }
};

/** Reply in the actions sheet closes it, then quotes the message (components/AvalonMessageSheet.tsx). */
export const sheetReply = () => {
  if (actionsFor === "none") return;
  const m = actionsFor;
  actionsFor = "none";
  if (!deleted[m]) composer = m;
};

/** An "opens" row closes the sheet, then navigates (AvalonMessageSheet.tsx). */
export const sheetOpensTarget = () => {
  if (actionsFor === "none") return;
  actionsFor = "none";
  above = "AvalonLead";
};

/** Swipe a posted message to reply (AvalonChatScreen.tsx). */
export const swipeReply = (m: Msg) => {
  if (!touchable() || !inChat(m) || deleted[m]) return;
  composer = m;
};

export const typeDraft = () => {
  if (!touchable() || composer !== "empty") return;
  composer = "draft";
};

/** Send or the reply chip's ×: the composer drops its reply (useAvalonComposerState.ts). */
export const sendOrClear = () => {
  if (!touchable() || composer === "empty") return;
  composer = "empty";
};

// ── Elsewhere ──────────────────────────────────────────────────────────────────────────────

/** Another device deletes a message: its row stays, marked deleted. */
export const deletedElsewhere = (m: Msg) => {
  if (scenario !== "touch" || deleted[m] || outside >= MAX_OUTSIDE) return;
  outside += 1;
  deleted[m] = true;
};

/** Another device settles an inline card: closes any active inline editor on it (`AvalonChoiceCard.tsx`). */
export const cardSettledElsewhere = (card: Card) => {
  if (scenario !== "touch" || cardState[card] === "settled" || outside >= MAX_OUTSIDE) return;
  outside += 1;
  cardState[card] = "settled";
  if (editingCard === card) editingCard = "none";
};

/**
 * A host ends this phone's session: its screens go, other hosts' stay (avalonRevocationReset,
 * avalonFormNavigation.ts, which keeps routes without a host such as Home and Settings), and
 * what the phone held of it with them (installAvalon.ts).
 */
export const sessionEnds = (env: Env) => {
  if (scenario !== "teardown" || outside >= MAX_OUTSIDE) return;
  outside += 1;
  ended[env] = true;
  const kept = routes().filter((route) => route.params?.environmentId !== env);
  if (kept.some((route) => route.name !== "Home" && route.name !== "SettingsAvalon")) return;
  if (chat !== "none") unmountChat();
};

/** Avalon becomes or stops being the whole app: Home afresh (avalonHome.ts, avalonShellReset). */
export const resetShell = () => {
  if (scenario !== "teardown" || outside >= MAX_OUTSIDE) return;
  outside += 1;
  settings = false;
  unmountChat();
};

/**
 * The host says the chat is gone for this reader: rescue the draft, leave for the list
 * (AvalonChatScreen.tsx, `avalonStackWithoutChat` with `avalonListRoute()`).
 */
export const chatLost = () => {
  if (scenario !== "teardown" || outside >= MAX_OUTSIDE || chat === "none") return;
  outside += 1;
  const left = avalonStackWithoutChat({ routes: routes() }, chat, "Home").routes;
  if (left.length !== 1 || left[0]?.name !== "Home") orphaned = true;
  unmountChat();
};

// ── Invariants ──────────────────────────────────────────────────────────────────────────────

/** One sheet or alert at a time, and only over the chat that opened it. */
export const atMostOneModalSheetOpen = () => sheetsOpen() <= 1 && (sheetsOpen() === 0 || onChat());

/**
 * However Back, a session end, a shell reset or a lost chat lands, the stack starts at the list,
 * a details sheet only sits over its chat, and nothing of a gone chat stays on the stack.
 */
export const backAlwaysUnwindsCleanly = () =>
  !orphaned &&
  (above === "none" || chat !== "none") &&
  !(settings && chat !== "none") &&
  (!backgrounded || (chat === "none" && !settings));

/** Nothing of a chat outlives its screen: no sheet, inline card edit, or draft for an ended host or a gone chat. */
export const hostSwitchDismissesOpenSheetsAndDrafts = () =>
  chat === "none"
    ? sheetsOpen() === 0 && composer === "empty" && editingCard === "none" && confirmFor === "none"
    : !ended[HOST_OF[chat]];

/** The reply always quotes a message of the chat on screen. */
export const swipeReplyTargetsValidMessageInCurrentChat = () =>
  composer === "empty" || composer === "draft" || chat === CHAT_OF[composer];

/** Inline card editor and confirm dialog always target a card in the active chat, and never edit a closed card. */
export const inlineCardStateMatchesActiveChat = () =>
  (editingCard === "none" ||
    (chat === CARD_CHAT[editingCard] && cardState[editingCard] === "open")) &&
  (confirmFor === "none" || chat === CARD_CHAT[confirmFor]);
