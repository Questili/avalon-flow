import type { CatalogueEntry } from "../../types.ts";
import e01 from "./e01-home.ts";
import e02 from "./e02-chat.ts";
import e03 from "./e03-people-agents.ts";
import e04 from "./e04-memory-scheduled-rules.ts";
import e05 from "./e05-tasks.ts";
import e06 from "./e06-money.ts";
import e07 from "./e07-clients.ts";
import e08 from "./e08-docs.ts";
import e09 from "./e09-settings.ts";
import e10 from "./e10-connections.ts";
import e11 from "./e11-chat-sheets.ts";
import e12 from "./e12-shared.ts";
import e13 from "./e13-pieces.ts";
import e14 from "./e14-older.ts";

export function phoneCandidates(): CatalogueEntry[] {
  const entries: CatalogueEntry[] = [];
  e01(entries);
  e02(entries);
  e03(entries);
  e04(entries);
  e05(entries);
  e06(entries);
  e07(entries);
  e08(entries);
  e09(entries);
  e10(entries);
  e11(entries);
  e12(entries);
  e13(entries);
  e14(entries);
  return entries;
}
