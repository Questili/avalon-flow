import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  type AvalonPersonId,
  type AvalonRecordId,
  type AvalonScopeId,
  avalonDeptScopeId,
  avalonPrivateScopeId,
  avalonProjectScopeId,
  parseAvalonScopeId,
} from "@t3tools/contracts";

// Which scope an existing chat, entry or file starts in. Today's sight is per person as well as
// per place (a task's holder, a draft's writer, a chat's members); a scope is one compartment, so
// what only named people see starts in `owners`. Nothing labelled, owner-only, from the bank or
// about money ever starts in `company`.

const FINANCE = avalonDeptScopeId("finance");
const SALES = avalonDeptScopeId("sales");

/**
 * The scope both `a` and `b` allow: neither widens the other. A private scope stays private,
 * `company` gives way to anything, and two different compartments leave only the owners, who are
 * in every compartment that is not one person's. Two people's own scopes share nobody and no
 * scope is empty, so those go to the owners too, as a doc from two mailboxes does.
 */
export const narrowerScope = (a: AvalonScopeId, b: AvalonScopeId): AvalonScopeId => {
  if (a === b) return a;
  const ownA = parseAvalonScopeId(a)?.kind === "private";
  const ownB = parseAvalonScopeId(b)?.kind === "private";
  if (ownA && ownB) return AVALON_SCOPE_OWNERS;
  if (ownA) return a;
  if (ownB) return b;
  if (a === AVALON_SCOPE_COMPANY) return b;
  if (b === AVALON_SCOPE_COMPANY) return a;
  return AVALON_SCOPE_OWNERS;
};

export interface RecordScopeFacts {
  readonly registerId: string;
  /** Saved from this person's own mailbox: theirs alone. */
  readonly privateTo: AvalonPersonId | null;
  /** A bank row, in Avalon's own register or the list adopted as the bank. */
  readonly bank: boolean;
  /** Labelled by a person or a kind, or through its client, project or deal; not a list's default. */
  readonly labelled: boolean;
  /** A doc from the company's mailbox, one Avalon can't read, or one kept from an owner-only turn. */
  readonly ownersDoc: boolean;
  /** A doc someone keeps as their own draft, shared with no one. */
  readonly draft: boolean;
  /** An entry of a team list whose section is switched off: closed below the owner level. */
  readonly closedList: boolean;
  /** A doc deleted for good from Files: nobody below the owner level opens it again. */
  readonly purged: boolean;
  /** A number Avalon works out with no target: its recipe stays the owners', shared or not. */
  readonly computedGoal: boolean;
  /**
   * A picture's doc: `open` when its latest version was made in a turn others read, `kept`
   * otherwise. Beyond that only its chat's readers see it, which no compartment names.
   */
  readonly picture: "open" | "kept" | null;
  /** An entry of one of the company's lists not opened to the team, or a doc that carries prices. */
  readonly money: boolean;
  /** An unlabelled entry of a list opened to the team, made since it opened. */
  readonly teamList: boolean;
  readonly teamShared: boolean;
  /** A doc filed under Company. */
  readonly companyHome: boolean;
  /** Its project, or `gone` when it names one that no longer exists. */
  readonly project: AvalonRecordId | "gone" | null;
  /** Its client: `gone` when it names one that no longer exists. */
  readonly client: "here" | "gone" | null;
}

export const recordScope = (recordId: AvalonRecordId, facts: RecordScopeFacts): AvalonScopeId => {
  if (facts.privateTo !== null) return avalonPrivateScopeId(facts.privateTo);
  if (
    facts.bank ||
    facts.labelled ||
    facts.ownersDoc ||
    facts.draft ||
    facts.closedList ||
    facts.purged ||
    facts.computedGoal ||
    (facts.registerId === "docs" && (facts.project === "gone" || facts.client === "gone"))
  )
    return AVALON_SCOPE_OWNERS;
  if (facts.money) return facts.teamShared ? FINANCE : AVALON_SCOPE_OWNERS;
  if (facts.picture !== null)
    return facts.picture === "open" && facts.teamShared
      ? AVALON_SCOPE_COMPANY
      : AVALON_SCOPE_OWNERS;
  if (facts.teamList) return AVALON_SCOPE_COMPANY;
  switch (facts.registerId) {
    case "projects":
      return avalonProjectScopeId(recordId);
    case "clients":
    case "contacts":
    case "deals":
      return SALES;
    case "work":
    case "milestones":
      // Shared with the team is the whole team's, in a project or not, as Work has always read it.
      if (facts.teamShared) return AVALON_SCOPE_COMPANY;
      return facts.project !== null && facts.project !== "gone"
        ? avalonProjectScopeId(facts.project)
        : AVALON_SCOPE_OWNERS;
    case "docs":
      if (facts.project === "gone") return AVALON_SCOPE_OWNERS;
      if (facts.project !== null) return avalonProjectScopeId(facts.project);
      if (facts.client === "gone") return AVALON_SCOPE_OWNERS;
      if (facts.client === "here") return SALES;
      return facts.teamShared || facts.companyHome ? AVALON_SCOPE_COMPANY : AVALON_SCOPE_OWNERS;
    default:
      return AVALON_SCOPE_OWNERS;
  }
};

/** A folder or file, or one of the folders above it. */
export interface FileNodeFacts {
  readonly audience: "team" | "owners" | null;
  readonly ownersOnly: boolean;
  readonly role: string | null;
  readonly trashed: boolean;
}

export interface FileScopeFacts {
  /** The folders above it from the top down, then itself; null when a folder above is missing. */
  readonly chain: ReadonlyArray<FileNodeFacts> | null;
  /** It came in from outside (mail, a download): Money's own mark never opens it. */
  readonly untrusted: boolean;
  /** Its doc's scope; `undefined` for a file that is no doc's, `null` for a doc with none yet. */
  readonly docScope: AvalonScopeId | null | undefined;
  /** A doc's file that is not the doc's latest version: Files opens it to no one below the owners. */
  readonly stale: boolean;
  /**
   * The scope of the client, project or task behind a folder role (`client:<id>`), by the role
   * without its given-up suffix. A role not here is one whose entry is gone.
   */
  readonly gateScope: (role: string) => AvalonScopeId | undefined;
}

const roleOf = (role: string) => {
  const at = role.indexOf("~");
  return at < 0 ? role : role.slice(0, at);
};
const isGate = (role: string) => /^(?:client|project|task):/.test(role);

export const fileScope = (facts: FileScopeFacts): AvalonScopeId => {
  if (facts.docScope === null || facts.chain === null) return AVALON_SCOPE_OWNERS;
  const roles = facts.chain.flatMap((node) => (node.role === null ? [] : [roleOf(node.role)]));
  if (
    facts.stale ||
    facts.chain.some((node) => node.trashed || node.audience === "owners") ||
    roles.some((role) => role === "mail" || role === "found" || role.startsWith("space:"))
  )
    return facts.docScope === undefined
      ? AVALON_SCOPE_OWNERS
      : narrowerScope(facts.docScope, AVALON_SCOPE_OWNERS);
  let scope = facts.docScope ?? AVALON_SCOPE_COMPANY;
  // Money's own mark opens with Money only under the Money folder itself, never one given up
  // (`money~<file>`).
  if (facts.chain.some((node) => node.ownersOnly))
    scope = narrowerScope(
      scope,
      !facts.untrusted && facts.chain.some((node) => node.role === "money")
        ? FINANCE
        : AVALON_SCOPE_OWNERS,
    );
  for (const role of roles)
    if (isGate(role)) scope = narrowerScope(scope, facts.gateScope(role) ?? AVALON_SCOPE_OWNERS);
  return scope;
};

export interface ChatScopeFacts {
  readonly kind: string;
  /** Every person ever in it, whether or not they left. */
  readonly people: ReadonlyArray<AvalonPersonId>;
  /**
   * Its task's scope, since whoever sees a task may open its discussion; `undefined` for a chat
   * about no task, `null` for a task with none yet.
   */
  readonly taskScope: AvalonScopeId | null | undefined;
}

/**
 * One person's chat with an agent is theirs alone. A group's sight is its members', which no
 * compartment names, so it starts in `owners`.
 */
export const chatScope = (facts: ChatScopeFacts): AvalonScopeId => {
  const [only, ...others] = new Set(facts.people);
  if (facts.kind === "direct")
    return only !== undefined && others.length === 0
      ? avalonPrivateScopeId(only)
      : AVALON_SCOPE_OWNERS;
  return facts.taskScope ?? AVALON_SCOPE_OWNERS;
};
