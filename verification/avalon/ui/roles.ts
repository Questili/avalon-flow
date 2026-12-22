// What each seeded role must never see. Canaries come from seed.jsonl and seed.ts.
export type Role = "owner" | "coowner" | "lead" | "member" | "member2" | "member3";

// The recruiting register is shared. Its sensitive text and prices require Money,
// independently of the project lead's right to see the existing INR quote.
const RECRUITING_MONEY = [
  /CANARY-COMP-SECRET/,
  /[$€]\s*\d/,
  /\b(?:USD|EUR)\s*\d|\d\s*(?:USD|EUR)\b/i,
];
const MONEY = [
  ...RECRUITING_MONEY,
  /₹\s?\d/, // any rupee amount
  /\b(?:Rs\.?|INR)\s?\d/,
  /\b\d{1,2},\d{2},\d{3}\b/, // Indian grouping: 7,31,941
  /INV\/\d{2}-\d{2}\/\d+/, // invoice number
  /\b(?:INV|QT|QUO|Q)-\d+\b/, // invoice and quote keys
];
const OWNER_PRIVATE = [/CANARY-PRIVATE/, /CANARY-PRIVATE-CHAT-SECRET/];
const CONTACT = [/canary\.candidate@/i, /canary\.anita@/i, /98450\s?73194/];

// What the seed shares with nobody: the invoice and quotes. A member with Can see Money who is on
// P-1 legitimately reads P-1's value (teamView.ts `seesProjectTerms`), but never unshared invoices/quotes.
const UNSHARED_MONEY = [/7,31,941/, /INV\/26-27\/731/, /3,54,000/, /\b(?:INV|QT|QUO|Q)-\d+\b/];

/** The places each member is given (`seed.ts` sets them): the properties key on these. */
export const PLACES = {
  lead: { clients: true, docs: true, money: false },
  // Zoya: no Clients, no Money.
  member: { clients: false, docs: true, money: false },
  // Kabir: Clients and Can see Money.
  member2: { clients: true, docs: true, money: true },
  member3: { clients: false, docs: true, money: true },
} as const;

type Kinds = { money: RegExp[]; ownerPrivate: RegExp[]; contact: RegExp[] };
const none: Kinds = { money: [], ownerPrivate: [], contact: [] };
const member = (places: (typeof PLACES)[keyof typeof PLACES]): Kinds => ({
  money: places.money ? UNSHARED_MONEY : MONEY,
  ownerPrivate: OWNER_PRIVATE,
  contact: places.clients ? [] : CONTACT,
});
export const FORBIDDEN: Record<Role, Kinds> = {
  owner: none,
  coowner: none,
  // Dev leads P-1, so its value and quote are his to see.
  lead: { ...none, money: RECRUITING_MONEY, ownerPrivate: OWNER_PRIVATE },
  member: member(PLACES.member),
  member2: member(PLACES.member2),
  member3: member(PLACES.member3),
};

let current: Role = "owner";
export const setRole = (role: Role) => {
  current = role;
};
export const role = () => current;
