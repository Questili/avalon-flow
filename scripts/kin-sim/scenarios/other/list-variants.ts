import type { SimRule } from "./types.local.ts";

export const replace = (method: string, value: unknown): SimRule => ({
  id: `other.fixture.${method}`,
  match: { method },
  action: { kind: "replace", value },
});
