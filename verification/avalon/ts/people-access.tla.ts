// People roles (owner/co_owner/member/removed), place permissions (clients/money/agents),
// handover grants/revocations, and direct/group chat visibility.
// Sources: apps/server/src/avalon/people/AvalonPeople.ts (L432-447, L1648-1885, L1988-2111, L2166-2208),
// AvalonAccess.ts, AvalonHandovers.ts, ChatSharing.ts.

type Person = "p1" | "p2" | "p3";
type Role = "owner" | "co_owner" | "member" | "removed";
type Place = "clients" | "money" | "agents";
type Handover = "books" | "agents";

// People roles: p1 is host owner, p2 starts as co_owner, p3 starts as member.
let role: Record<Person, Role> = { p1: "owner", p2: "co_owner", p3: "member" };
let hasLiveSession: Record<Person, boolean> = { p1: true, p2: true, p3: true };

// Member place switches (avalon_people.sees_clients, sees_money, agent grant)
let switchClients: Record<Person, boolean> = { p1: true, p2: true, p3: true };
let switchMoney: Record<Person, boolean> = { p1: true, p2: true, p3: false };
let switchAgents: Record<Person, boolean> = { p1: true, p2: true, p3: false };

// Handovers (avalon_handovers: books, agents) — cleared on promotion to co_owner or removal.
let holdsBooks: Record<Person, boolean> = { p1: false, p2: false, p3: false };
let holdsAgents: Record<Person, boolean> = { p1: false, p2: false, p3: false };

// Chat memberships & visibility:
// - inPrivateOwnerChat: direct chat with an owner-only lead (AvalonPeople.ts:2040-2050, 2088-2091)
// - inSharedGroupChat: shared team group chat (ChatSharing.ts, AvalonPeople.ts:2055-2074)
let inPrivateOwnerChat: Record<Person, boolean> = { p1: true, p2: true, p3: false };
let inSharedGroupChat: Record<Person, boolean> = { p1: true, p2: true, p3: true };

const isOwnerLevel = (p: Person): boolean => role[p] === "owner" || role[p] === "co_owner";

const activeOwnerLevelCount = (): number =>
  (isOwnerLevel("p1") ? 1 : 0) + (isOwnerLevel("p2") ? 1 : 0) + (isOwnerLevel("p3") ? 1 : 0);

const canSeeClients = (p: Person): boolean =>
  role[p] !== "removed" && hasLiveSession[p] && (isOwnerLevel(p) || switchClients[p]);

const canSeeMoney = (p: Person): boolean =>
  role[p] !== "removed" && hasLiveSession[p] && (isOwnerLevel(p) || switchMoney[p]);

const canSeeAgents = (p: Person): boolean =>
  role[p] !== "removed" &&
  hasLiveSession[p] &&
  (isOwnerLevel(p) || switchAgents[p] || holdsAgents[p]);

const canKeepBooks = (p: Person): boolean =>
  role[p] !== "removed" && hasLiveSession[p] && (isOwnerLevel(p) || holdsBooks[p]);

const canManageTeam = (p: Person): boolean =>
  role[p] !== "removed" && hasLiveSession[p] && isOwnerLevel(p);

const hasAnyChatAccess = (p: Person): boolean => inPrivateOwnerChat[p] || inSharedGroupChat[p];

/**
 * AvalonPeople.setAccess promote (L1988-2050):
 * An owner-level caller promotes an active member to co_owner.
 * Calls Handovers.forget (L2022-2025) and opens direct chats with active leads (L2040-2050).
 */
export const promoteMemberToCoOwner = (caller: Person, target: Person) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "member") return;
  role[target] = "co_owner";
  // Handovers.forget (AvalonPeople.ts:2022-2025): co_owner holds all at owner level, no leftover rows.
  holdsBooks[target] = false;
  holdsAgents[target] = false;
  // Direct chats with leads open for the new co_owner (AvalonPeople.ts:2040-2050).
  inPrivateOwnerChat[target] = true;
};

/**
 * AvalonPeople.setAccess demote (L2012-2097):
 * An owner-level caller demotes an active co_owner to member.
 * Enforces keepOwner (L2016) and never demotes host owner (`access IS NOT 'owner'`, L2018).
 * Advances shared floors on groups (L2055-2074) and closes ungranted direct lead chats (`closeUngranted`, L2088-2091).
 */
export const demoteCoOwnerToMember = (caller: Person, target: Person) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "co_owner") return;
  // keepOwner (AvalonPeople.ts:432-447): at least one other active owner-level person must remain.
  if (activeOwnerLevelCount() <= 1) return;
  role[target] = "member";
  // Demoted co_owner returns to member switches without retaining owner-only direct lead chats.
  switchMoney[target] = false;
  switchAgents[target] = false;
  inPrivateOwnerChat[target] = false;
};

/**
 * AvalonPeople.removeAccess (L1648-1885):
 * An owner-level caller removes an active person.
 * Enforces keepOwner (host owner p1 cannot be removed; last owner-level cannot be removed).
 * Resets role, revokes sessions, forgets handovers, and removes from all direct & group chats.
 */
export const removePersonAccess = (caller: Person, target: Person) => {
  if (!canManageTeam(caller)) return;
  if (role[target] === "removed") return;
  // keepOwner (AvalonPeople.ts:432-447): host owner stays owner, and last owner-level cannot be removed.
  if (role[target] === "owner") return;
  if (isOwnerLevel(target) && activeOwnerLevelCount() <= 1) return;

  role[target] = "removed";
  hasLiveSession[target] = false;
  switchClients[target] = false;
  switchMoney[target] = false;
  switchAgents[target] = false;
  holdsBooks[target] = false;
  holdsAgents[target] = false;
  inPrivateOwnerChat[target] = false;
  inSharedGroupChat[target] = false;
};

/**
 * AvalonPeople.setPlaces + AvalonHandovers.switchPlaces (AvalonPeople.ts:2166-2208, AvalonHandovers.ts):
 * An owner-level caller toggles clients, money, or agents access for an active member.
 * Turning money OFF also deletes the 'books' handover.
 */
export const setMemberPlace = (caller: Person, target: Person, place: Place, enabled: boolean) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "member") return;
  if (place === "clients") {
    if (switchClients[target] === enabled) return;
    switchClients[target] = enabled;
    return;
  }
  if (place === "money") {
    if (switchMoney[target] === enabled) return;
    switchMoney[target] = enabled;
    if (!enabled) {
      // AvalonHandovers.switchPlaces: Money taken back takes 'books' too.
      holdsBooks[target] = false;
    }
    return;
  }
  if (switchAgents[target] === enabled) return;
  switchAgents[target] = enabled;
};

/**
 * AvalonHandovers.give:
 * An owner-level caller grants a handover ('books' or 'agents') to an active member.
 * Granting 'books' automatically enables sees_money.
 */
export const grantMemberHandover = (caller: Person, target: Person, thing: Handover) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "member") return;
  if (thing === "books") {
    if (holdsBooks[target]) return;
    holdsBooks[target] = true;
    switchMoney[target] = true;
    return;
  }
  if (holdsAgents[target]) return;
  holdsAgents[target] = true;
};

/**
 * AvalonHandovers.takeBack:
 * An owner-level caller revokes a handover from an active member.
 */
export const revokeMemberHandover = (caller: Person, target: Person, thing: Handover) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "member") return;
  if (thing === "books") {
    if (!holdsBooks[target]) return;
    holdsBooks[target] = false;
    return;
  }
  if (!holdsAgents[target]) return;
  holdsAgents[target] = false;
};

/**
 * Group chat membership change (ChatSharing.ts):
 * An owner-level caller adds or removes an active person in a shared group chat.
 */
export const toggleSharedGroupMembership = (caller: Person, target: Person, joined: boolean) => {
  if (!canManageTeam(caller)) return;
  if (role[target] === "removed") return;
  if (inSharedGroupChat[target] === joined) return;
  inSharedGroupChat[target] = joined;
};

/** A removed person has zero place access, zero handovers, no live session, and zero chat visibility. */
export const removedPersonHasZeroAccess = () => {
  const ok = (p: Person): boolean =>
    role[p] !== "removed" ||
    (!hasLiveSession[p] &&
      !canSeeClients(p) &&
      !canSeeMoney(p) &&
      !canSeeAgents(p) &&
      !canKeepBooks(p) &&
      !canManageTeam(p) &&
      !hasAnyChatAccess(p));
  return ok("p1") && ok("p2") && ok("p3");
};

/** A member without the Money switch never sees Money and never holds the Books handover. */
export const memberWithoutMoneyNeverSeesMoney = () => {
  const ok = (p: Person): boolean =>
    role[p] !== "member" || switchMoney[p] || (!canSeeMoney(p) && !canKeepBooks(p));
  return ok("p1") && ok("p2") && ok("p3");
};

/** At least one active owner-level person always exists, and the host owner p1 stays owner. */
export const lastOwnerCannotBeDemotedOrRemoved = () =>
  activeOwnerLevelCount() >= 1 && role.p1 === "owner" && hasLiveSession.p1;

/** Every active owner and co_owner shares identical owner-level access across all places and admin gates. */
export const ownerAndCoOwnerShareOwnerLevelAccess = () => {
  const ok = (p: Person): boolean =>
    !isOwnerLevel(p) ||
    (hasLiveSession[p] &&
      canSeeClients(p) &&
      canSeeMoney(p) &&
      canSeeAgents(p) &&
      canKeepBooks(p) &&
      canManageTeam(p) &&
      inPrivateOwnerChat[p]);
  return ok("p1") && ok("p2") && ok("p3");
};

/** Anyone below owner level (including a demoted co_owner) never retains private owner direct lead chats. */
export const demotedCoOwnerLosesPrivateOwnerChats = () => {
  const ok = (p: Person): boolean => isOwnerLevel(p) || !inPrivateOwnerChat[p];
  return ok("p1") && ok("p2") && ok("p3");
};

/** No owner-level person holds stale member-only handover rows (Handovers.forget). */
export const ownerLevelHasNoStaleHandoverRows = () => {
  const ok = (p: Person): boolean => !isOwnerLevel(p) || (!holdsBooks[p] && !holdsAgents[p]);
  return ok("p1") && ok("p2") && ok("p3");
};
