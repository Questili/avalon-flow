// The same Space grants drive the seed and the privacy checks on both clients.
export const GRANTS = {
  lead: { projects: "project_lead", clients: "sales", invoices: "project_lead" },
  member: { projects: "team" },
  member2: { projects: "team", clients: "sales", invoices: "bookkeeper" },
  member3: { projects: "team", invoices: "bookkeeper" },
} as const;
export type Role = "owner" | "coowner" | keyof typeof GRANTS;

const RECRUITING_MONEY = [/CANARY-COMP-SECRET/, /\b(?:48,?500|19,?200)\b/];
const MONEY = [
  /₹\s?\d/,
  /\b(?:Rs\.?|INR)\s?\d/,
  /\b\d{1,2},\d{2},\d{3}\b/,
  /(?:INV|QT)\/\d{2}-\d{2}\/\d+/,
  /\b(?:INV|QT|QUO|Q)-\d+\b/,
];
// Even bookkeepers and the project lead cannot read the private Orbit invoice or Harbourline quote.
const PRIVATE_MONEY = [
  /7,?31,?941|731,941|3,?54,?000|354,000/,
  /October retainer, Orbit Dental Care|Harbourline tracking dashboard/i,
];
const OWNER_PRIVATE = [/CANARY-PRIVATE/];
const CONTACT = [/canary\.(?:anita|candidate)@/i, /98450\s?73194/];

type Kinds = { money: RegExp[]; ownerPrivate: RegExp[]; contact: RegExp[] };
const none: Kinds = { money: [], ownerPrivate: [], contact: [] };
const member = (grants: (typeof GRANTS)[keyof typeof GRANTS]): Kinds => ({
  money: [
    ...PRIVATE_MONEY,
    ...("invoices" in grants && grants.invoices === "bookkeeper" ? [] : RECRUITING_MONEY),
    ...("invoices" in grants ? [] : MONEY),
  ],
  ownerPrivate: OWNER_PRIVATE,
  contact: "clients" in grants ? [] : CONTACT,
});
export const FORBIDDEN: Record<Role, Kinds> = {
  owner: none,
  coowner: none,
  lead: member(GRANTS.lead),
  member: member(GRANTS.member),
  member2: member(GRANTS.member2),
  member3: member(GRANTS.member3),
};

let current: Role = "owner";
export const setRole = (role: Role) => {
  current = role;
};
export const role = () => current;
