// A single displayed target and two reverse links (one outside the first page).
// Permissions can change between shape, read, and write. A shape only selects data.
type Person = "owner" | "member" | "removed";
type Place = "none" | "clients" | "money" | "docs";
type Field = "ordinary" | "contact" | "money";
let person: Person = "member";
let registerPlace: Place = "none";
let fieldKind: Field = "ordinary";
let clients = false;
let money = false;
let docs = false;
let books = false;
let neverTeam = false;
let requiresBooks = false;
let unauthorizedWrite = false;
let targetAllowed = false;
let sourceAllowed = false;
let selected = false;

const active = () => person !== "removed";
const owner = () => person === "owner";
const placeOn = () =>
  registerPlace === "none" ||
  (registerPlace === "clients" && clients) ||
  (registerPlace === "docs" && docs) ||
  (registerPlace === "money" && money);
const open = () => active() && (owner() || (!neverTeam && placeOn() && (!requiresBooks || books)));
const readable = () =>
  open() &&
  targetAllowed &&
  (owner() ||
    fieldKind === "ordinary" ||
    (fieldKind === "contact" && clients) ||
    (fieldKind === "money" && money));
const visible = () => selected && readable();
const total = () => (visible() ? 2 + (sourceAllowed ? 7 : 0) : 0);
const canPay = () => visible() && (owner() || (money && books));

export const changeRole = (next: Person) => {
  person = next;
};
export const changePolicy = (place: Place, privateList: boolean) => {
  registerPlace = place;
  neverTeam = privateList;
};
export const protectRegister = () => {
  requiresBooks = !requiresBooks;
};
export const edit = (payment: boolean) => {
  if (!visible() || (payment && !canPay())) return;
  if (person === "removed" || (person === "member" && (requiresBooks || payment) && !books))
    unauthorizedWrite = true;
};
export const toggleClients = () => {
  clients = !clients;
};
export const toggleMoney = () => {
  money = !money;
};
export const toggleDocs = () => {
  docs = !docs;
};
export const toggleBooks = () => {
  books = !books;
};
export const labelTarget = () => {
  targetAllowed = !targetAllowed;
};
export const labelSource = () => {
  sourceAllowed = !sourceAllowed;
};
export const shape = (kind: Field, show: boolean) => {
  fieldKind = kind;
  selected = show;
};

export const ShapeCannotElevateAccess = () =>
  !visible() || (person !== "removed" && targetAllowed && (person === "owner" || !neverTeam));
export const RollupsExcludeHiddenRows = () =>
  (!visible() && total() === 0) || (visible() && total() === (sourceAllowed ? 9 : 2));
export const ContactFieldsRequireClientsPlace = () =>
  fieldKind !== "contact" || !visible() || person === "owner" || clients;
export const RegisterPlaceEnforced = () =>
  !visible() ||
  person === "owner" ||
  ((registerPlace !== "money" || money) &&
    (registerPlace !== "clients" || clients) &&
    (registerPlace !== "docs" || docs) &&
    (fieldKind !== "money" || money));
export const BooksActionRequiresHandover = () =>
  !unauthorizedWrite &&
  (!canPay() || person === "owner" || (person === "member" && books && money));
