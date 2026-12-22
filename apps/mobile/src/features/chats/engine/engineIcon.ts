import { KIN_ENGINE_ICONS, type KinEngineIcon } from "@t3tools/contracts";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";

const SYMBOLS = {
  people: "person.2",
  person: "person.crop.circle",
  briefcase: "briefcase",
  building: "building.2",
  home: "house",
  shop: "storefront",
  money: "banknote",
  bank: "building.columns",
  document: "doc.text",
  cart: "cart",
  chart: "chart.bar",
  target: "target",
  flag: "flag",
  tasks: "checklist",
  board: "rectangle.split.3x1",
  calendar: "calendar",
  book: "book",
  mail: "envelope",
  phone: "phone",
  box: "shippingbox",
  truck: "truck.box",
  car: "car",
  plane: "airplane",
  map: "map",
  globe: "globe",
  tools: "wrench.and.screwdriver",
  leaf: "leaf",
  food: "fork.knife",
  heart: "heart",
  medical: "stethoscope",
  school: "graduationcap",
  camera: "camera",
  music: "music.note",
  scissors: "scissors",
  key: "key",
  star: "star",
  gift: "gift",
  ticket: "ticket",
  laptop: "laptopcomputer",
  paw: "pawprint",
  bed: "bed.double",
  gym: "dumbbell",
  idea: "lightbulb",
  squares: "square.grid.2x2",
} satisfies Readonly<Record<KinEngineIcon, AppSymbolName>>;

/** A Space's icon on the phone; the squares when it has none. */
export const engineIcon = (icon: KinEngineIcon | undefined) => SYMBOLS[icon ?? "squares"];

export const isEngineIcon = (icon: string | undefined): icon is KinEngineIcon =>
  KIN_ENGINE_ICONS.some((one) => one === icon);
