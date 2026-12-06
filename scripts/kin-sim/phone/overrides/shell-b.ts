import type { PhoneOverride } from "./chat-shell.ts";
import { chatRecipes } from "./shell-b/chats.ts";
import { companyRecipes } from "./shell-b/company.ts";
import { deviceRecipes } from "./shell-b/devices.ts";
import { groupRecipes } from "./shell-b/groups.ts";
import { moneyRecipes } from "./shell-b/money.ts";

export const shellBOverrides: Readonly<Record<string, PhoneOverride>> = {
  ...companyRecipes,
  ...deviceRecipes,
  ...groupRecipes,
  ...chatRecipes,
  ...moneyRecipes,
};
