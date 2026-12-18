// People roles (owner/co_owner/member/removed), place permissions (clients/money/agents),
// handover grants/revocations, and direct/group chat visibility.
// Sources: KinPeople.ts (L436-451, L1652-1810, L2006-2312), KinAccess.ts (L29, L77-92),
// KinHandovers.ts (L67-285), ChatSharing.ts (L85-137, L274-318).

type Person = "p1" | "p2" | "p3";
type Role = "owner" | "co_owner" | "member" | "removed";
type Place = "clients" | "money" | "agents";
type Handover = "books" | "agents";

// People roles: p1 is host owner, p2 starts as co_owner, p3 starts as member.
let role: Record<Person, Role> = { p1: "owner", p2: "co_owner", p3: "member" };
let hasLiveSession: Record<Person, boolean> = { p1: true, p2: true, p3: true };

// Member place switches (kin_people.sees_clients, sees_money, agent grant)
let switchClients: Record<Person, boolean> = { p1: true, p2: true, p3: true };
let switchMoney: Record<Person, boolean> = { p1: true, p2: true, p3: false };
let switchAgents: Record<Person, boolean> = { p1: true, p2: true, p3: false };

// Handovers (kin_handovers: books, agents) — cleared on promotion to co_owner or removal.
let holdsBooks: Record<Person, boolean> = { p1: false, p2: false, p3: false };
let holdsAgents: Record<Person, boolean> = { p1: false, p2: false, p3: false };

// Chat memberships & visibility
// - inOwnerTeamRoom: owner-level-only Team room (KinPeople.ts:2061-2112, 2164-2192)
// - inPrivateOwnerChat: direct chat with an owner-only lead (KinPeople.ts:2115-2125, 2193)
// - inSharedGroupChat: shared team group chat (ChatSharing.ts:85-137)
let inOwnerTeamRoom: Record<Person, boolean> = { p1: true, p2: true, p3: false };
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

const hasAnyChatAccess = (p: Person): boolean =>
  inOwnerTeamRoom[p] || inPrivateOwnerChat[p] || inSharedGroupChat[p];

/**
 * KinPeople.setAccess promote (L2006-2125):
 * An owner-level caller promotes an active member to co_owner.
 * Calls Handovers.forget, joins Team room, and opens direct chats with leads.
 */
export const promoteMemberToCoOwner = (caller: Person, target: Person) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "member") return;
  role[target] = "co_owner";
  // Handovers.forget (KinPeople.ts:2044-2047): co_owner holds all at owner level, no leftover rows.
  holdsBooks[target] = false;
  holdsAgents[target] = false;
  // Joins Team room & direct chats with leads (KinPeople.ts:2061-2125).
  inOwnerTeamRoom[target] = true;
  inPrivateOwnerChat[target] = true;
};

/**
 * KinPeople.setAccess demote (L2030-2201):
 * An owner-level caller demotes an active co_owner to member.
 * Enforces keepOwner (L2034) and never demotes host owner (`access IS NOT 'owner'`, L2040).
 * Leaves Team room (L2164-2192) and closes ungranted direct lead chats (`closeUngranted`, L2193).
 */
export const demoteCoOwnerToMember = (caller: Person, target: Person) => {
  if (!canManageTeam(caller)) return;
  if (role[target] !== "co_owner") return;
  // keepOwner (KinPeople.ts:436-451): at least one other active owner-level person must remain.
  if (activeOwnerLevelCount() <= 1) return;
  role[target] = "member";
  // Demoted co_owner returns to member switches without inheriting owner-only rooms/chats.
  switchMoney[target] = false;
  switchAgents[target] = false;
  inOwnerTeamRoom[target] = false;
  inPrivateOwnerChat[target] = false;
};

/**
 * KinPeople.removeAccess (L1652-1810):
 * An owner-level caller removes an active person.
 * Enforces keepOwner (L1681: host owner p1 cannot be removed; last owner-level cannot be removed).
 * Resets role, revokes sessions, forgets handovers, and removes from all direct & group chats.
 */
export const removePersonAccess = (caller: Person, target: Person) => {
  if (!canManageTeam(caller)) return;
  if (role[target] === "removed") return;
  // keepOwner (KinPeople.ts:436-451): host owner stays owner, and last owner-level cannot be removed.
  if (role[target] === "owner") return;
  if (isOwnerLevel(target) && activeOwnerLevelCount() <= 1) return;

  role[target] = "removed";
  hasLiveSession[target] = false;
  switchClients[target] = false;
  switchMoney[target] = false;
  switchAgents[target] = false;
  holdsBooks[target] = false;
  holdsAgents[target] = false;
  inOwnerTeamRoom[target] = false;
  inPrivateOwnerChat[target] = false;
  inSharedGroupChat[target] = false;
};

/**
 * KinPeople.setPlaces + KinHandovers.switchPlaces (KinPeople.ts:2270-2312, KinHandovers.ts:80-128):
 * An owner-level caller toggles clients, money, or agents access for an active member.
 * Turning money OFF also deletes the 'books' handover (KinHandovers.ts:110-112).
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
      // KinHandovers.switchPlaces (L110-112): Money taken back takes 'books' too.
      holdsBooks[target] = false;
    }
    return;
  }
  if (switchAgents[target] === enabled) return;
  switchAgents[target] = enabled;
};

/**
 * KinHandovers.give (L185-251):
 * An owner-level caller grants a handover ('books' or 'agents') to an active member.
 * Granting 'books' automatically enables sees_money (L234-235).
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
 * KinHandovers.takeBack (L185-251):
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
 * Group chat membership change (ChatSharing.ts:85-137):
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
      inOwnerTeamRoom[p] &&
      inPrivateOwnerChat[p]);
  return ok("p1") && ok("p2") && ok("p3");
};

/** Anyone below owner level (including a demoted co_owner) never retains private owner chats or Team room. */
export const demotedCoOwnerLosesPrivateOwnerChats = () => {
  const ok = (p: Person): boolean =>
    isOwnerLevel(p) || (!inOwnerTeamRoom[p] && !inPrivateOwnerChat[p]);
  return ok("p1") && ok("p2") && ok("p3");
};

/** No owner-level person holds stale member-only handover rows (Handovers.forget). */
export const ownerLevelHasNoStaleHandoverRows = () => {
  const ok = (p: Person): boolean => !isOwnerLevel(p) || (!holdsBooks[p] && !holdsAgents[p]);
  return ok("p1") && ok("p2") && ok("p3");
};
