// Sources: chat/privateDocs.ts, chat/AvalonChatRepository.ts, lead/LeadPrompt.ts.
// A sender and one arbitrary other active human: any violating reader can be
// chosen as that witness. Direct means one human and an agent. Places are
// independent for each member; ordinary includes a readable project doc.
type Reader = "owner" | "co_owner" | "member" | "memberMoney" | "memberClients" | "memberBoth";
type Principal = "person" | "agent" | "codingKey";
type Ref = "doc" | "record" | "space";
type Place = "ordinary" | "money" | "clients";
type Chat = "direct" | "shared";

let sender: Reader = "owner";
let other: Reader = "member";
let chat: Chat = "direct";
let ref: Ref = "doc";
let place: Place = "ordinary";
let outside = false;
let privateAtSend = false;
let principal: Principal = "person";
let accepted = false;
// Place access alone need not give access to a specific row or version.
type Excluded = "neither" | "sender" | "peer";
let excluded: Excluded = "neither";
export function RestrictTarget(who: Excluded) {
  if (!accepted) excluded = who;
}

export function Readers(author: Reader, peer: Reader, scope: Chat) {
  if (accepted) return;
  sender = author;
  other = peer;
  chat = scope;
}

export function Point(kind: Ref, requires: Place, stamped: boolean, sensitive: boolean) {
  if (accepted || (stamped && kind !== "record")) return;
  ref = kind;
  place = requires;
  outside = stamped;
  privateAtSend = sensitive;
}

const ownerLevel = (who: Reader) => who === "owner" || who === "co_owner";
const canRead = (who: Reader) =>
  ownerLevel(who) ||
  (!privateAtSend &&
    (place === "ordinary" ||
      who === "memberBoth" ||
      (place === "money" && who === "memberMoney") ||
      (place === "clients" && who === "memberClients")));

let sensitiveNow = false;
let lostSight = false;
export function Send(as: Principal) {
  if (accepted || as !== "person" || excluded === "sender" || !canRead(sender)) return;
  if (chat === "shared" && (privateAtSend || excluded === "peer" || !canRead(other))) return;
  principal = as;
  accepted = true;
  sensitiveNow = privateAtSend;
}

// Re-read from history or prepare a later turn. Loss of record access by
// either reader is sufficient to redact the shared projection.
export function ChangeAccess(sensitive: boolean, revoked: boolean) {
  if (!accepted) return;
  sensitiveNow = sensitive;
  lostSight = revoked;
}

const shown = () =>
  accepted && !lostSight && (!sensitiveNow || (ownerLevel(sender) && chat === "direct"));
const label = () => (shown() ? "title" : "placeholder");
const businessNumber = () => shown() && ref === "record";
// Inspect either segment of the assembled prompt, not just whether its
// author is human. Both segments can be present on the very same message.
type Segment = "body" | "context";
let segment: Segment = "body";
export function InspectPrompt(part: Segment) {
  if (accepted) segment = part;
}
const typedByPerson = () => principal === "person" && segment === "body";
const turnOutside = () => shown() && ref === "record" && outside;

// Independent denial rules for the admission snapshot, not today's policy.
const denied = (reader: Reader) =>
  reader !== "owner" &&
  reader !== "co_owner" &&
  (privateAtSend ||
    (place === "money" && (reader === "member" || reader === "memberClients")) ||
    (place === "clients" && (reader === "member" || reader === "memberMoney")));

export const ContextRespectsEveryReader = () =>
  !accepted ||
  (excluded !== "sender" &&
    !denied(sender) &&
    (chat === "direct" || (excluded === "neither" && !privateAtSend && !denied(other))));
export const ContextNeverTyped = () => !accepted || segment === "body" || !typedByPerson();
export const ContextCarriesStamp = () => !outside || label() !== "title" || turnOutside();
export const RevokedContextMasks = () =>
  !accepted ||
  (!lostSight && (!sensitiveNow || (chat === "direct" && ownerLevel(sender)))) ||
  (label() === "placeholder" && !businessNumber());
export const AgentAndKeyCannotPoint = () => !accepted || principal === "person";
