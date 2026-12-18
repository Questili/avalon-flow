// One person on Web and Phone, checked with TLA-ts: a device removed mid-session, both devices
// tapping Confirm on one held Send/Payment card, a stale session reconnecting, and the org's stream.
// Every Kin RPC resolves its caller again (kin/chat/KinIdentity.ts L205-235); a stream resolves it
// once at subscribe (kin/chat/rpcHandlers.ts L320-370). Paths are under apps/server/src/.

type Device = "web" | "phone";
type Path = "owner" | "member";
type Socket = "open" | "closed";
// The removal's transaction: none, written but not committed, committed.
type Removal = "none" | "open" | "committed";
// One Confirm RPC: idle, sent over the socket, claimed and running (ActionGateway L361-386), done.
type Rpc = "idle" | "sent" | "running" | "done";
type Op = "held" | "ok" | "error";

const MAX_REVISION = 2;
const MAX_DROPS = 1;
const MAX_RECONNECTS = 2;

let removal: Record<Device, Removal> = { web: "none", phone: "none" };
let socket: Record<Device, Socket> = { web: "open", phone: "open" };
// `clientRemoved` reached the socket's watcher, which hasn't read the row yet.
let watcherWoken: Record<Device, boolean> = { web: false, phone: false };
let closedByRemoval: Record<Device, boolean> = { web: false, phone: false };
let drops = 0;
let reconnects = 0;
let staleReconnectRefused: Record<Device, boolean> = { web: false, phone: false };

// The held card (kin_operations row): status and tapped_by.
let op: Op = "held";
let tappedBy: Device | "none" = "none";
let runs = 0;
let rpc: Record<Device, Rpc> = { web: "idle", phone: "idle" };
// Ghosts: a device passed the identity check, or opened a socket, after its removal committed.
let actedAfterRemoval: Record<Device, boolean> = { web: false, phone: false };
let openedAfterRemoval: Record<Device, boolean> = { web: false, phone: false };

// KinRefreshHub revisions (chat/KinRefreshHub.ts L74-131) and what each device has been sent.
let revision = 0;
let seen: Record<Device, number> = { web: 0, phone: 0 };
let eventAfterCommit: Record<Device, boolean> = { web: false, phone: false };
let eventAfterTeardown: Record<Device, boolean> = { web: false, phone: false };

/** The server ends the socket's RPCs (ws.ts L5156-5168 races the RPC server against invalidation). */
const closeSocket = (device: Device) => {
  socket[device] = "closed";
  watcherWoken[device] = false;
  if (rpc[device] === "sent") rpc[device] = "idle";
  if (rpc[device] === "running") {
    // Claimed rows always settle: an interrupt settles "Stopped before it finished." (L373-383).
    op = "error";
    rpc[device] = "done";
  }
};

// KinPeople.revokeDevice. The owner's own devices (L1449-1499) commit, then SessionStore.revoke
// publishes `clientRemoved`. Anyone else's (L1500-1549) revoke inside `sql.withTransaction`, so the
// event (SessionStore.ts L1209-1216, not `afterCommit`) reaches the socket's watcher before the
// commit, and its WAL reader (AuthSessions.getById, `readOnly`) still sees the session live.
/** SQLite has one writer: a second removal waits, then its `deviceLive` check (L1510-1515) sees it. */
export const beginRevoke = (caller: Device, target: Device, path: Path) => {
  if (caller === target || socket[caller] !== "open") return;
  if (removal[caller] !== "none" || removal[target] !== "none") return;
  if (path === "owner") {
    removal[target] = "committed";
    revision = Math.min(MAX_REVISION, revision + 1);
  } else {
    removal[target] = "open";
  }
  if (socket[target] === "open") watcherWoken[target] = true;
};

/** The member path's transaction commits; `refresh.touch("people")` bumps after commit (L1544). */
export const commitRevoke = (target: Device) => {
  if (removal[target] !== "open") return;
  removal[target] = "committed";
  revision = Math.min(MAX_REVISION, revision + 1);
};

/** The woken watcher reads the rows (awaitInvalidation L1307-1312); uncommitted, it sleeps again. */
export const watcherReads = (device: Device) => {
  if (!watcherWoken[device] || socket[device] !== "open") return;
  if (removal[device] === "committed") {
    closedByRemoval[device] = true;
    closeSocket(device);
  } else {
    watcherWoken[device] = false;
  }
};

/** SESSION_RECHECK_INTERVAL: the watcher reads the rows again at least every minute (L1325-1330). */
export const recheckTimer = (device: Device) => {
  if (socket[device] !== "open" || removal[device] !== "committed") return;
  closedByRemoval[device] = true;
  closeSocket(device);
};

/** Wi-Fi drops, the phone sleeps, a relay restarts. */
export const networkDrop = (device: Device) => {
  if (socket[device] !== "open" || drops >= MAX_DROPS) return;
  drops += 1;
  closeSocket(device);
};

/**
 * A closed device reconnects with the session it holds: authenticateWebSocketUpgrade verifies it
 * through SessionStore.verifyWebSocketToken, which refuses a committed revocation (L1143-1147).
 */
export const reconnect = (device: Device) => {
  if (socket[device] !== "closed" || reconnects >= MAX_RECONNECTS) return;
  reconnects += 1;
  const verified = removal[device] !== "committed";
  if (!verified) {
    staleReconnectRefused[device] = true;
    return;
  }
  socket[device] = "open";
  openedAfterRemoval[device] ||= !verified;
  // The new socket's watcher reads the rows first, so an earlier wake-up is spent.
  watcherWoken[device] = false;
};

/** Anything the org commits (a message, a card): the hub moves after the commit. */
export const publish = () => {
  if (revision >= MAX_REVISION) return;
  revision += 1;
};

/** A subscribed stream sends the newer revision down its socket. */
export const deliver = (device: Device) => {
  if (socket[device] !== "open" || seen[device] >= revision) return;
  seen[device] = revision;
  if (removal[device] === "committed") eventAfterCommit[device] = true;
  if (closedByRemoval[device]) eventAfterTeardown[device] = true;
};

/** The person taps Confirm on the card from this device. */
export const tapConfirm = (device: Device) => {
  if (socket[device] !== "open" || rpc[device] !== "idle" || op !== "held") return;
  rpc[device] = "sent";
};

/**
 * The server runs the Confirm: KinIdentity.resolve reads the session and binding again (L207-218)
 * and finds no person once the removal committed; then ActionGateway.confirm claims the held row
 * once (`claim`, L227-233; checks L321, L365-368). A claim that passed the identity check just
 * before the commit belongs before the removal, so the action may still finish after it.
 */
export const serverConfirm = (device: Device) => {
  if (rpc[device] !== "sent" || socket[device] !== "open") return;
  const signedIn = removal[device] !== "committed";
  if (!signedIn || op !== "held" || tappedBy !== "none") {
    rpc[device] = "done";
    return;
  }
  if (removal[device] === "committed") actedAfterRemoval[device] = true;
  tappedBy = device;
  rpc[device] = "running";
};

/** The claimed action runs and settles its row. */
export const finishConfirm = (device: Device) => {
  if (rpc[device] !== "running") return;
  runs += 1;
  op = "ok";
  rpc[device] = "done";
};

/** Once a device's removal commits, it never claims a card or opens a socket again. */
export const revokedDeviceCannotActAfterRevocation = () =>
  !actedAfterRemoval.web &&
  !actedAfterRemoval.phone &&
  !openedAfterRemoval.web &&
  !openedAfterRemoval.phone;

/** Two devices tapping Confirm on one card run it at most once, claimed by one of them. */
export const dualDeviceConfirmExecutesAtMostOnce = () =>
  runs <= 1 &&
  (op === "held" || tappedBy !== "none") &&
  (rpc.web !== "running" || tappedBy === "web") &&
  (rpc.phone !== "running" || tappedBy === "phone");

/** A device whose socket the removal closed is sent nothing newer, on that socket or a new one. */
export const revokedDeviceReceivesNoNewStreamEvents = () =>
  !eventAfterTeardown.web && !eventAfterTeardown.phone;

/** Removing one device never removes, closes or refuses the other. */
export const activeDeviceContinuesAfterOtherRevoked = () =>
  (removal.web === "none" || removal.phone === "none") &&
  (!closedByRemoval.web || removal.web === "committed") &&
  (!closedByRemoval.phone || removal.phone === "committed") &&
  (!staleReconnectRefused.web || removal.web === "committed") &&
  (!staleReconnectRefused.phone || removal.phone === "committed");

// Stricter, and false today: no stream event after the commit (`!eventAfterCommit.web && ...`).
// beginRevoke (member) -> watcherReads (uncommitted) -> commitRevoke -> deliver: the removed device
// hears the org until SESSION_RECHECK_INTERVAL (SessionStore.ts L498, one minute) closes it.
