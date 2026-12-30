import { normalizeSearchText } from "@t3tools/shared/searchRanking";

/** Names and typed text as every search compares them: T3's folding, with a Turkish "ı" as "i". */
export const avalonSearchText = (text: string) => normalizeSearchText(text).replaceAll("ı", "i");
