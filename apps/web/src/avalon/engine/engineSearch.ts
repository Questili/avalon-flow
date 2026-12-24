import { validatedSearch } from "../avalonPlaceSearch";

const isScreen = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(value);
const isRecord = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 120;

/** The screen and the open record ride in the address, so either can be linked to. */
export const validateEngineSearch = (
  search: Record<string, unknown>,
): { readonly screen?: string; readonly record?: string } =>
  validatedSearch(search, ["screen", "record"], {
    ...(isScreen(search.screen) ? { screen: search.screen } : {}),
    ...(isRecord(search.record) ? { record: search.record } : {}),
  });
