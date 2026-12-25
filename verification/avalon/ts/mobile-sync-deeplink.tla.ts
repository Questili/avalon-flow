// The phone's outbox and push deep links on iOS and Android, checked with TLA-ts. Two scenarios,
// chosen at the start so their states add: outbox (flaps, backgrounding, OS kill, cold start) and
// deeplink (a tapped push racing cold start, host switch, sign-out, an archived or lost chat).
// Paths: client-runtime = packages/client-runtime/src/avalon/, chats = apps/mobile/src/features/chats/.
import {
  avalonLeftEverything,
  avalonSignOutGroup,
} from "../../../packages/client-runtime/src/avalon/avalonDeviceGroup.ts";

// Wi-Fi, cellular and the relay differ only in route: the outbox sees a socket that is up or down.
// chats/state/avalonChatStack.ts is copied below: importing it makes CI install Expo for its tsconfig.

type Scenario = "outbox" | "deeplink";
type Platform = "ios" | "android";
type Env = "A" | "B";
type App = "active" | "background" | "dead";
type Entry = "none" | "waiting" | "sending" | "sent" | "gone";
type Request = "none" | "out" | "reached";
type Access = "ok" | "archived" | "forbidden";
type View = "none" | "loading" | "ready" | "readOnly" | "ended";
type Act = "none" | "pending" | "inFlight" | "done" | "refused" | "dropped";
type Route = {
  name: "Home" | "AvalonChats" | "AvalonChat";
  params?: { chatId: "c1"; environmentId: Env };
};

const MAX_FLAPS = 1;
// With one flap, enough for a send to stop after AUTO_TRIES with the socket still up.
const MAX_TIMEOUTS = 2;
const AUTO_TRIES = 3;
const PUSH_CHAT = "c1";

// oxlint-disable-next-line no-unassigned-vars -- TLA-ts starts an unassigned `let` at every value.
let scenario!: Scenario;
// Chosen in the outbox scenario. A push opens through the same Expo calls on both platforms.
let platform: Platform | "unset" = "unset";

let app: App = "active";
let networkUp = true;
let socketUp = true;
let flaps = 0;
let timeouts = 0;
let backgrounded = false;
let killed = false;
let avalonHost: Env = "A";
let hostSwitched = false;
let left: Array<Env> = [];

// ── Outbox (client-runtime avalonOutbox.ts) ─────────────────────────────────────────────────────
let enqueued = false;
let entry: Entry = "none";
let onDisk = false;
let stopped = false;
let autoTries = 0;
let request: Request = "none";
let serverCopies: Record<Env, number> = { A: 0, B: 0 };
let shown = 0;

// ── Deep link (notifications/installAvalonNotifications.ts, chats/installAvalon.ts) ────────────────
let pushChosen = false;
let pushEnv: Env = "A";
let access: Access = "ok";
let tapped = false;
let navPending = false;
let navSession = 0;
let navigations = 0;
let sessionGen: Record<Env, number> = { A: 0, B: 0 };
let stack: Array<Route> = [{ name: "Home" }];
let view: View = "none";
let viewFrom: Env | "none" = "none";
let draftRescued = false;
// Where the stack ended after the lost chat sent the reader back.
let fellBackTo: "none" | Route["name"] = "none";
let act: Act = "none";
// The host a button posted to, and the Avalon host at that moment.
let actPostedTo: Env | "none" = "none";
let actPostedUnder: Env | "none" = "none";

/** chats/state/avalonChatStack.ts L3-24, verbatim but for the route type. */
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

const jsRuns = () => app === "active" || (app === "background" && platform === "android");
const chatRoutes = () => stack.filter((route) => route.name === "AvalonChat");

// ── Shared: network, app lifecycle, hosts ───────────────────────────────────────────────────

/** Wi-Fi to cellular, a dead zone, or the direct route failing over to the relay: the socket drops. */
export const flap = (deadZone: boolean) => {
  if (scenario !== "outbox" || platform === "unset" || flaps >= MAX_FLAPS || !socketUp) return;
  flaps += 1;
  socketUp = false;
  networkUp = !deadZone;
  if (request === "out") request = "none";
};

/** The dead zone ends. */
/** @fair */
export const networkReturns = () => {
  if (networkUp) return;
  networkUp = true;
};

/**
 * The socket comes back (direct on Wi-Fi, the relay on cellular). A new session wakes the outbox:
 * sends that stopped on their own start over (avalonOutbox.ts L851-870, `fresh`).
 */
/** @fair */
export const connect = () => {
  if (socketUp || !networkUp || !jsRuns()) return;
  socketUp = true;
  stopped = false;
  autoTries = 0;
};

/**
 * Home button or app switcher. iOS suspends JS and its socket at once; Android keeps both until
 * Doze. An in-flight enqueue's file write finishes in the background time both grant.
 */
export const background = () => {
  if (scenario !== "outbox" || app !== "active" || backgrounded) return;
  backgrounded = true;
  app = "background";
  if (platform === "ios") socketUp = false;
};

/** The person comes back: the app's return wakes the outbox like a new session (L851-870). */
/** @fair */
export const foreground = () => {
  if (app !== "background") return;
  app = "active";
  stopped = false;
  autoTries = 0;
};

/** The OS reclaims the backgrounded app. Memory goes; the outbox file stays. */
export const osKill = () => {
  if (app !== "background" || killed) return;
  killed = true;
  app = "dead";
  socketUp = false;
  entry = "none";
  if (request === "out") request = "none";
  navPending = false;
};

/**
 * Cold start, by the person or a push: `load` reads the file and every record comes back waiting,
 * its state never stored (avalonOutbox.ts L444-455 strips `state`; L497-530 loads).
 */
/** @fair */
export const coldStart = () => {
  if (app !== "dead") return;
  app = "active";
  stack = [{ name: "Home" }];
  view = "none";
  viewFrom = "none";
  if (onDisk) entry = "waiting";
  stopped = false;
  autoTries = 0;
  if (request === "reached") request = "none";
};

/**
 * The person makes the other computer Avalon's host (useAvalonHostChooser); routes keep their own. The
 * outbox never reads it: an entry names its environment.
 */
export const switchHost = () => {
  if (scenario !== "deeplink" || hostSwitched || app !== "active") return;
  hostSwitched = true;
  avalonHost = avalonHost === "A" ? "B" : "A";
};

// "Sign out of <team>" (client-runtime avalonDevice.ts `avalonSignOutGroup`): the team's computers go,
// with their unsent messages (avalonOutbox.ts `clearEnvironment`, L811-820), pending buttons
// (installAvalonNotifications.ts L111-117) and screens (chats/avalonFormNavigation.ts L8-27).
/** Checked in the deeplink scenario, where it races a tap; in the outbox it only empties it. */
export const signOut = (env: Env, oneTeam: boolean) => {
  if (scenario !== "deeplink" || left.length > 0 || app !== "active") return;
  // Leaving the other team alone touches nothing the push needs.
  if (!oneTeam && env !== pushEnv) return;
  const group = avalonSignOutGroup<Env>(
    [
      { environmentId: "A", label: "Studio Mac", team: "Acme", connected: true },
      { environmentId: "B", label: "Mini", team: oneTeam ? "Acme" : "Beta", connected: true },
    ],
    env,
  );
  left = [...group];
  for (const id of group) sessionGen[id] = 1;
  if (left.includes("A")) {
    entry = "none";
    onDisk = false;
    request = "none";
  }
  if (act === "pending" && left.includes(pushEnv)) act = "dropped";
  stack = stack.filter(
    (route) => route.params === undefined || !left.includes(route.params.environmentId),
  );
  if (stack.length === 0 || avalonLeftEverything<Env>(["A", "B"], left)) stack = [{ name: "Home" }];
};

// ── Outbox ─────────────────────────────────────────────────────────────────────────────────

export const choosePlatform = (os: Platform) => {
  if (scenario !== "outbox" || platform !== "unset") return;
  platform = os;
};

/** The composer sends: `enqueue` sets the entry, then awaits its save (avalonOutbox.ts L725-783). */
export const enqueue = () => {
  if (scenario !== "outbox" || platform === "unset" || enqueued || app !== "active") return;
  enqueued = true;
  entry = "waiting";
  onDisk = true;
};

/**
 * deliverIn(A) claims the oldest waiting entry, one at a time, only for its own environment
 * (L657-715; deliverOne's claim L611-632). The Avalon host doesn't matter: the entry names A.
 */
/** @fair */
export const startSend = () => {
  if (entry !== "waiting" || stopped || !socketUp || !jsRuns() || request !== "none") return;
  entry = "sending";
  request = "out";
};

/**
 * The host stores it, deduped by (chat, author, clientMessageId): a resend of a stored id returns
 * the stored message (AvalonChatRepository.ts L2895-2925).
 */
/** @fair */
export const serverReceives = () => {
  if (request !== "out" || !socketUp) return;
  request = "reached";
  if (serverCopies.A === 0) serverCopies.A = 1;
};

/** The ack: `posted` marks it sent, and a sent entry is never written to the file (L444-445). */
export const ackArrives = () => {
  if (request !== "reached" || !socketUp || !jsRuns() || entry !== "sending") return;
  request = "none";
  entry = "sent";
  onDisk = false;
};

/**
 * No answer in 30s, or the socket dropped under it: the entry waits again, and after three such
 * tries without a hand it stops until Try again or a new session (L645-654). The timer always
 * fires; a host too slow to answer a request it got is the budgeted case. A reply that comes after
 * the timeout still posts the entry (`settleLate`, L556-572): `request` stays reached.
 */
/** @fair */
export const sendFails = () => {
  if (entry !== "sending" || !jsRuns()) return;
  if (socketUp && request !== "none") {
    if (timeouts >= MAX_TIMEOUTS) return;
    timeouts += 1;
  }
  if (request === "out") request = "none";
  autoTries += 1;
  entry = "waiting";
  if (autoTries >= AUTO_TRIES) stopped = true;
};

/** The late reply posts an entry that was waiting again (`settleLate`, L556-572). */
export const lateAck = () => {
  if (request !== "reached" || entry !== "waiting" || !socketUp || !jsRuns()) return;
  request = "none";
  entry = "sent";
  onDisk = false;
};

/** "Not sent after 3 tries" offers Try again; `deliver` sends stopped ones too (L722-723). */
/** @fair */
export const tryAgain = () => {
  if (!stopped || app !== "active") return;
  stopped = false;
  autoTries = 0;
};

/**
 * The chat's stream carries the stored message: the feed shows it from the stream, and
 * `forgetEchoed` drops the entry by clientMessageId (L800-809; splitAvalonOutbox L954-974).
 */
export const streamEcho = () => {
  if (serverCopies.A === 0 || shown === 1 || !socketUp || !jsRuns()) return;
  shown = 1;
  if (entry !== "none") entry = "gone";
  onDisk = false;
  if (request === "reached") request = "none";
};

// ── Deep link ──────────────────────────────────────────────────────────────────────────────

/**
 * Which push arrives: its host, the chat's state for this reader, and whether the app is killed
 * (the tap cold-starts it) or running. The person taps its card button, which also opens the chat.
 */
export const choosePush = (env: Env, chat: Access, cold: boolean) => {
  if (scenario !== "deeplink" || pushChosen) return;
  pushChosen = true;
  if (cold) {
    app = "dead";
    socketUp = false;
  }
  pushEnv = env;
  access = chat;
};

/**
 * The tap: from a cold start the app reads `getLastNotificationResponse` (L216-218), otherwise the
 * listener hands it over (L215); `handled` keeps a response key once (L205-207). Either way it
 * notes the session it was tapped under (L208).
 */
export const tapPush = () => {
  if (!pushChosen || tapped || app === "background" || left.includes(pushEnv)) return;
  tapped = true;
  if (app === "dead") {
    app = "active";
    stack = [{ name: "Home" }];
  }
  navPending = true;
  navSession = sessionGen[pushEnv];
  act = "pending";
};

/**
 * Navigation is ready (`whenRootNavigationReady`): the push opens only if that host's session is
 * the one it was tapped under (L209-212), on the route's own host (AvalonChat linking, routes.tsx
 * L521-526: every Avalon host uses the same org id).
 */
export const navigationReady = () => {
  if (!navPending || app !== "active") return;
  navPending = false;
  if (sessionGen[pushEnv] !== navSession) return;
  navigations += 1;
  stack = [...stack, { name: "AvalonChat", params: { chatId: PUSH_CHAT, environmentId: pushEnv } }];
  view = "loading";
};

/**
 * The chat screen reads its host from the route, not the saved host (AvalonChatScreen.tsx L355-356,
 * `useAvalonHostAt`), then the chat: an archived chat still opens, read-only; one the reader lost is
 * `not_found` (avalonChatFeed.ts L102-104), so the screen rescues the draft and leaves for the list
 * (AvalonChatScreen.tsx L958-973, `avalonStackWithoutChat`).
 */
export const chatLoads = () => {
  const top = stack[stack.length - 1];
  if (view !== "loading" || top?.params === undefined || !socketUp || !jsRuns()) return;
  const host = top.params.environmentId;
  viewFrom = host;
  if (left.includes(host)) {
    view = "ended";
    return;
  }
  if (access === "forbidden") {
    draftRescued = true;
    stack = avalonStackWithoutChat({ routes: stack }, PUSH_CHAT, "AvalonChats")
      .routes as Array<Route>;
    fellBackTo = stack[stack.length - 1]?.name ?? "none";
    view = "none";
    return;
  }
  view = access === "archived" ? "readOnly" : "ready";
};

/**
 * A card button posts once the Avalon host it names is connected; a push from another host is dropped
 * (notifications/avalonPushPayload.ts L458-469 `avalonActionDelivery`, installAvalonNotifications.ts
 * L119-155).
 */
export const deliverAct = () => {
  if (act !== "pending" || app !== "active") return;
  if (avalonHost !== pushEnv) {
    act = "dropped";
    return;
  }
  if (!socketUp) return;
  act = "inFlight";
  actPostedTo = pushEnv;
  actPostedUnder = avalonHost;
};

/** The host answers the button: a closed card or a lost chat is a final refusal (L134-141). */
export const actAnswered = () => {
  if (act !== "inFlight") return;
  act = access === "ok" ? "done" : "refused";
};

// ── Invariants ──────────────────────────────────────────────────────────────────────────────

/** Flaps, timeouts and resends never store or show the message twice, nor on the other host. */
export const outboxMessageNeverDuplicatedAcrossFlap = () =>
  serverCopies.A <= 1 &&
  serverCopies.B === 0 &&
  shown <= serverCopies.A &&
  (shown === 0 || entry === "gone" || entry === "none");

/** A queued message is always somewhere it will be sent from or already stored: the file or the host. */
export const outboxMessageNeverLostOnBackgroundResume = () =>
  !enqueued || serverCopies.A === 1 || onDisk;

/** A tapped push opens its own host's chat and org once, and its button posts only there. */
export const deepLinkNeverOpensWrongHostOrOrg = () =>
  chatRoutes().every((route) => route.params?.environmentId === pushEnv) &&
  (viewFrom === "none" || viewFrom === pushEnv) &&
  (actPostedTo === "none" || (actPostedTo === pushEnv && actPostedUnder === pushEnv)) &&
  navigations <= 1;

/** A lost chat leaves for the list with the draft rescued; an archived one opens read-only. */
export const archivedOrForbiddenDeepLinkFallsBackCleanly = () =>
  (access !== "forbidden" || (view !== "ready" && view !== "readOnly")) &&
  (access !== "archived" || view !== "ready") &&
  (access === "ok" || act !== "done") &&
  (fellBackTo === "none" || (fellBackTo === "AvalonChats" && draftRescued)) &&
  (fellBackTo === "none" || left.length > 0 || chatRoutes().length === 0);

// ── Liveness ────────────────────────────────────────────────────────────────────────────────

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const delivered = () => serverCopies.A === 1;

/** Once the network settles, the person returns and taps Try again when asked, it arrives. */
/** @leadsTo delivered */
export const queuedMessageDeliversOnceOnline = () => scenario === "outbox" && enqueued;
