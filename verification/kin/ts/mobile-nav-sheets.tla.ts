// The phone's Kin navigation on iOS and Android, checked with TLA-ts: the root stack, a chat's own
// sheets, its approval dock and composer, and Back, a session end, a shell reset or a lost chat while
// they are open. Two scenarios, chosen at the start so their states add: touch and teardown. Paths
// are under apps/mobile/src/features/chats/ unless named.

// Every push needs the chat on top, so the stack is Home, then Settings or a chat, then at most one
// details sheet over it: `settings`, `chat` and `above`. `routes()` names them as routes.tsx does.
// `kinStackWithoutChat` is copied: importing it makes CI install Expo for its tsconfig.
type Scenario = "touch" | "teardown";
type Platform = "ios" | "android";
type Env = "A" | "B";
type ChatId = "c1" | "c2";
type Msg = "m1" | "m2";
type Card = "k1" | "k2";
type Above = "none" | "KinGroup" | "KinLead";
type Route = {
  name: "Home" | "KinChat" | "KinGroup" | "KinLead" | "SettingsKin";
  params?: { chatId: ChatId; environmentId: Env };
};

// Two chats in a row show a reply can't follow the person into the next one.
const MAX_OPENS = 2;
// One thing done elsewhere per run (a deletion, a card answered, a session end, a reset, a loss).
const MAX_OUTSIDE = 1;
// c1 (on host A) holds m1, c2 (on host B) holds m2.
const CHAT_OF: Record<Msg, ChatId> = { m1: "c1", m2: "c2" };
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

// The mounted chat screen's own state: KinChatScreen.tsx L1192-1200 (`previewFile`, `actions`,
// `receiptFor`, each its own useState), the composer (react/useKinComposerState.ts L137) and the
// dock (components/KinApprovalDock.tsx L29). All of it lives in the KinChat route's screen, keyed
// by `${environmentId}:${chatId}` (KinChatScreen.tsx L880-882), so it goes when the route goes.
let actionsFor: Msg | "none" = "none";
let receiptFor: Msg | "none" = "none";
let preview = false;
let confirmOpen = false;
// The composer: empty, words typed, or answering a message (with or without words).
let composer: Msg | "empty" | "draft" = "empty";
let collapsed = true;
let dockCurrent: Card | "none" = "none";

let deleted: Record<Msg, boolean> = { m1: false, m2: false };
let cardOpen: Record<Card, boolean> = { k1: true, k2: true };

const sheetsOpen = () =>
  (actionsFor !== "none" ? 1 : 0) +
  (receiptFor !== "none" ? 1 : 0) +
  (preview ? 1 : 0) +
  (confirmOpen ? 1 : 0);
const onChat = () => chat !== "none" && above === "none";
// A presented sheet or alert takes every touch beneath it (KinPlainSheet.tsx `accessibilityViewIsModal`,
// react-native-screens FormSheet; FilePreviewModal; Alert).
const touchable = () => !backgrounded && onChat() && sheetsOpen() === 0;
const inChat = (m: Msg) => chat === CHAT_OF[m];

const routes = (): Array<Route> => {
  if (settings) return [{ name: "Home" }, { name: "SettingsKin" }];
  if (chat === "none") return [{ name: "Home" }];
  const params = { chatId: chat, environmentId: HOST_OF[chat] };
  const shown: Array<Route> = [{ name: "Home" }, { name: "KinChat", params }];
  return above === "none" ? shown : [...shown, { name: above, params }];
};

/** state/kinChatStack.ts L3-24, verbatim but for the route type. */
const CHAT_SCREENS = new Set(["KinChat", "KinGroup", "KinGroupForm"]);
const kinStackWithoutChat = (
  state: { readonly routes: ReadonlyArray<Route> },
  chatId: string,
  listRoute: "Home" | "KinChats",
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
  confirmOpen = false;
  composer = "empty";
  collapsed = true;
  dockCurrent = "none";
};

/** Exact oldest-first dock order and position (client-runtime react/useKinChatDocks.ts L57-84). */
const dockCards = (): Array<Card> => {
  const out: Array<Card> = [];
  if (cardOpen.k1) out.push("k1");
  if (cardOpen.k2) out.push("k2");
  return out;
};
const dockIndex = (): number => {
  const items = dockCards();
  if (items.length === 0) return -1;
  if (dockCurrent === "none") return 0;
  const found = items.indexOf(dockCurrent);
  return found >= 0 ? found : 0;
};

// ── Navigation ─────────────────────────────────────────────────────────────────────────────

/** From the list, a chat on its host; a fresh screen keyed to that chat. */
export const openChat = (id: ChatId) => {
  if (backgrounded || settings || chat !== "none" || opens >= MAX_OPENS || ended[HOST_OF[id]])
    return;
  opens += 1;
  chat = id;
};

/** The app bar opens the agent's or group's details, a sheet route (routes.tsx L527-548). */
export const openDetails = (sheet: "KinGroup" | "KinLead") => {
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
  if (backgrounded || confirmOpen) return;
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

// ── The chat's sheets ──────────────────────────────────────────────────────────────────────

/** Long-press opens the message's actions (KinChatScreen.tsx L1197-1198, L2341-2369). */
export const longPress = (m: Msg) => {
  if (!touchable() || !inChat(m) || deleted[m]) return;
  actionsFor = m;
};

/** A turn's receipt (L1791, L2370-2377). */
export const openReceipt = (m: Msg) => {
  if (!touchable() || !inChat(m)) return;
  receiptFor = m;
};

/** An attachment's preview (L2340). */
export const openPreview = () => {
  if (!touchable()) return;
  preview = true;
};

/** A confirm alert (components/ui/Dialog.tsx L17-27), here from the expanded docked card. */
export const askConfirm = () => {
  if (!touchable() || collapsed || dockIndex() < 0) return;
  confirmOpen = true;
};

/** The alert's buttons: Confirm settles the card shown, Cancel leaves it. */
export const answerConfirm = (yes: boolean) => {
  if (!confirmOpen) return;
  confirmOpen = false;
  const shown = dockCards()[dockIndex()];
  if (yes && shown !== undefined) cardOpen[shown] = false;
};

/** Reply in the actions sheet closes it, then quotes the message (components/KinMessageSheet.tsx L203-211). */
export const sheetReply = () => {
  if (actionsFor === "none") return;
  const m = actionsFor;
  actionsFor = "none";
  if (!deleted[m]) composer = m;
};

/** An "opens" row closes the sheet, then navigates (KinMessageSheet.tsx L229-237). */
export const sheetOpensTarget = () => {
  if (actionsFor === "none") return;
  actionsFor = "none";
  above = "KinLead";
};

/** Swipe a posted message to reply (KinChatScreen.tsx L1785-1789). */
export const swipeReply = (m: Msg) => {
  if (!touchable() || !inChat(m) || deleted[m]) return;
  composer = m;
};

export const typeDraft = () => {
  if (!touchable() || composer !== "empty") return;
  composer = "draft";
};

/** Send or the reply chip's ×: the composer drops its reply (useKinComposerState.ts L209-248). */
export const sendOrClear = () => {
  if (!touchable() || composer === "empty") return;
  composer = "empty";
};

// ── The approval dock ──────────────────────────────────────────────────────────────────────

export const toggleDock = () => {
  if (!touchable() || dockIndex() < 0) return;
  collapsed = !collapsed;
};

/** Next and Previous (useKinChatDocks.ts L104-127). */
export const dockStep = (by: -1 | 1) => {
  if (!touchable()) return;
  const items = dockCards();
  const next = dockIndex() + by;
  if (next < 0 || next >= items.length) return;
  dockCurrent = items[next]!;
};

// ── Elsewhere ──────────────────────────────────────────────────────────────────────────────

/** Another device deletes a message: its row stays, marked deleted. */
export const deletedElsewhere = (m: Msg) => {
  if (scenario !== "touch" || deleted[m] || outside >= MAX_OUTSIDE) return;
  outside += 1;
  deleted[m] = true;
};

/** Another device answers a card: it leaves the dock (useKinChatDocks.ts L75). */
export const cardSettledElsewhere = (card: Card) => {
  if (scenario !== "touch" || !cardOpen[card] || outside >= MAX_OUTSIDE) return;
  outside += 1;
  cardOpen[card] = false;
};

/**
 * A host ends this phone's session: its screens go, other hosts' stay (kinRevocationReset,
 * kinFormNavigation.ts L8-27, which keeps routes without a host such as Home and Settings), and
 * what the phone held of it with them (installKin.ts L64-77).
 */
export const sessionEnds = (env: Env) => {
  if (scenario !== "teardown" || outside >= MAX_OUTSIDE) return;
  outside += 1;
  ended[env] = true;
  const kept = routes().filter((route) => route.params?.environmentId !== env);
  if (kept.some((route) => route.name !== "Home" && route.name !== "SettingsKin")) return;
  if (chat !== "none") unmountChat();
};

/** Kin becomes or stops being the whole app: Home afresh (kinHome.ts L78-85, kinShellReset). */
export const resetShell = () => {
  if (scenario !== "teardown" || outside >= MAX_OUTSIDE) return;
  outside += 1;
  settings = false;
  unmountChat();
};

/**
 * The host says the chat is gone for this reader: rescue the draft, leave for the list
 * (KinChatScreen.tsx L958-973, `kinStackWithoutChat` with `kinListRoute()`).
 */
export const chatLost = () => {
  if (scenario !== "teardown" || outside >= MAX_OUTSIDE || chat === "none") return;
  outside += 1;
  const left = kinStackWithoutChat({ routes: routes() }, chat, "Home").routes;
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

/** Nothing of a chat outlives its screen: no sheet, reply or draft for an ended host or a gone chat. */
export const hostSwitchDismissesOpenSheetsAndDrafts = () =>
  chat === "none"
    ? sheetsOpen() === 0 && composer === "empty" && dockCurrent === "none"
    : !ended[HOST_OF[chat]];

/** The reply always quotes a message of the chat on screen. */
export const swipeReplyTargetsValidMessageInCurrentChat = () =>
  composer === "empty" || composer === "draft" || chat === CHAT_OF[composer];

/** The dock's position is -1 exactly when nothing waits, otherwise an open card. */
export const approvalDockIndexAlwaysValid = () => {
  const items = dockCards();
  const index = dockIndex();
  if (items.length === 0) return index === -1;
  return index >= 0 && index < items.length && cardOpen[items[index]!];
};
