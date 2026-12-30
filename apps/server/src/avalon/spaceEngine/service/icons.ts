import { AVALON_ENGINE_ICONS, type AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";

import type { Def } from "../lang.ts";

/** Words that suggest a picture when a definition names none. Only a picture hangs on them. */
const WORDS: Readonly<Record<Exclude<AvalonEngineIcon, "squares">, string>> = {
  people: "client customer contact team staff member crew guest donor volunteer tenant group",
  person: "candidate applicant employee profile",
  briefcase: "project case matter job engagement hiring",
  building: "property site office apartment unit construction facility",
  home: "house household family rent",
  shop: "store retail counter outlet",
  money: "invoice payment bill expense spending salary payroll fee finance cash",
  bank: "account statement loan trust",
  document: "contract policy form report permit licence license filing agreement paper",
  cart: "order purchase buying procurement supplier vendor",
  chart: "metric number report forecast analytics budget",
  target: "deal lead goal pipeline prospect sale opportunity",
  flag: "milestone plan objective campaign",
  tasks: "task todo checklist chore action",
  board: "sprint backlog bug feature roadmap",
  calendar: "booking appointment event schedule shift leave holiday meeting session visit",
  book: "library lesson reading knowledge",
  mail: "letter newsletter message",
  phone: "call hotline",
  box: "stock item inventory product warehouse asset material part",
  truck: "delivery shipment freight fleet dispatch van lorry",
  car: "vehicle driver garage",
  plane: "trip travel flight tour",
  map: "route territory area location",
  globe: "website domain country",
  tools: "repair maintenance equipment machine service tool",
  leaf: "farm crop garden plant harvest field",
  food: "menu recipe kitchen restaurant meal table ingredient",
  heart: "care charity grant wellbeing",
  medical: "patient clinic doctor treatment prescription lab",
  school: "student class course batch teacher exam school",
  camera: "photo shoot video footage",
  music: "song gig band",
  scissors: "salon tailor stitching cutting",
  key: "rental lease locker",
  star: "review rating feedback award",
  gift: "reward voucher gift",
  ticket: "ticket support complaint request",
  laptop: "device computer software subscription",
  paw: "pet animal kennel",
  bed: "room hotel stay",
  gym: "workout trainer fitness membership",
  idea: "idea research experiment",
};
const single = (word: string) =>
  word
    .replace(/ies$/, "y")
    .replace(/(ss|x|ch|sh)es$/, "$1")
    .replace(/([^s])s$/, "$1");
const BY_WORD = new Map<string, AvalonEngineIcon>();
for (const name of AVALON_ENGINE_ICONS)
  for (const word of [name, ...(name === "squares" ? [] : WORDS[name].split(" "))])
    if (!BY_WORD.has(single(word))) BY_WORD.set(single(word), name);

/** The one it names, else the first its own words suggest: its name, then its kinds in order. */
export const iconOf = (
  def: Pick<Def, "icon" | "name" | "space"> & { readonly kinds?: object },
): AvalonEngineIcon | undefined => {
  const named = AVALON_ENGINE_ICONS.find((one) => one === def.icon);
  if (named !== undefined) return named;
  const words = [def.name, def.space, ...Object.keys(def.kinds ?? {})].flatMap((text) =>
    String(text ?? "")
      .toLowerCase()
      .split(/[^\p{L}]+/u),
  );
  for (const word of words) {
    const found = BY_WORD.get(single(word));
    if (found !== undefined) return found;
  }
  return undefined;
};
/** For a wire shape that leaves out what isn't there. */
export const iconPart = (def: Parameters<typeof iconOf>[0]) => {
  const icon = iconOf(def);
  return icon === undefined ? {} : { icon };
};
