import { AVALON_BILLS_SUBPAGE, AVALON_MAIL_RULES_SUBPAGE } from "./avalonSettingsHolding";

/** What Connections has open inside it, as `&open=` names it; the page itself is null. */
export type AvalonConnectionsSubpage =
  | { readonly kind: "connection"; readonly id: string }
  /** One of the reader's own: a mailbox, or a service connected with their key. */
  | { readonly kind: "mine"; readonly id: string }
  | { readonly kind: "github" }
  /** GitHub's repos: those Avalon watches, or with `account` the ones its App works on there. */
  | { readonly kind: "githubRepos"; readonly account: string | null }
  | { readonly kind: "mailRules" }
  | { readonly kind: "bills" }
  | {
      readonly kind: "rule";
      /** The mailbox the rule is on. */
      readonly id: string;
      readonly ruleId: string;
      /** Opened from the mailbox's Removed group. */
      readonly removed: boolean;
      /** Opened from every mailbox's rules, so going up returns there. */
      readonly fromAll: boolean;
    };

const GITHUB = "github";
const GITHUB_REPOS = `${GITHUB}/repos`;
const GITHUB_ACCOUNT = `${GITHUB}/account/`;
const MINE = "mine/";
const REMOVED = "removed";

/** The address of a subpage: a rule's starts with the address of the subpage it opened from. */
export function avalonConnectionsSubpageAddress(subpage: AvalonConnectionsSubpage): string {
  switch (subpage.kind) {
    case "mine":
      return `${MINE}${subpage.id}`;
    case "github":
      return GITHUB;
    case "githubRepos":
      return subpage.account === null ? GITHUB_REPOS : `${GITHUB_ACCOUNT}${subpage.account}`;
    case "mailRules":
      return AVALON_MAIL_RULES_SUBPAGE;
    case "bills":
      return AVALON_BILLS_SUBPAGE;
    case "connection":
      return subpage.id;
    case "rule":
      return [
        ...(subpage.fromAll ? [AVALON_MAIL_RULES_SUBPAGE] : []),
        subpage.id,
        subpage.ruleId,
        ...(subpage.removed ? [REMOVED] : []),
      ].join("/");
  }
}

/** The subpage an address names, or null for the page itself. */
export function avalonConnectionsSubpageAt(address: string): AvalonConnectionsSubpage | null {
  if (address === "") return null;
  if (address === GITHUB) return { kind: "github" };
  if (address === GITHUB_REPOS) return { kind: "githubRepos", account: null };
  // An address cut off after its prefix names nothing.
  if (address === GITHUB_ACCOUNT || address === MINE) return null;
  if (address.startsWith(GITHUB_ACCOUNT))
    return { kind: "githubRepos", account: address.slice(GITHUB_ACCOUNT.length) };
  if (address.startsWith(MINE)) return { kind: "mine", id: address.slice(MINE.length) };
  if (address === AVALON_MAIL_RULES_SUBPAGE) return { kind: "mailRules" };
  if (address === AVALON_BILLS_SUBPAGE) return { kind: "bills" };
  const parts = address.split("/");
  const fromAll = parts[0] === AVALON_MAIL_RULES_SUBPAGE;
  const [id, ruleId, removed] = fromAll ? parts.slice(1) : parts;
  if (id === undefined || id === "") return null;
  return ruleId === undefined || ruleId === ""
    ? { kind: "connection", id }
    : { kind: "rule", id, ruleId, removed: removed === REMOVED, fromAll };
}
