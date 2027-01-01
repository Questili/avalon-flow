import type { AvalonFilesChanged } from "@t3tools/contracts/avalonFiles";

const AS_THEY_WERE = "The files are back as they were.";
const ONE_RENAMED = {
  file: "The file is back with a new name, as the old one was taken.",
  folder: "The folder is back with a new name, as the old one was taken.",
};
const SOME_RENAMED = "The files are back. Some have a new name, as the old one was taken.";
const RENAMED: ReadonlySet<string> = new Set([...Object.values(ONE_RENAMED), SOME_RENAMED]);

/** What a Files card says once undone. Never a name: not everyone in its chat may see the file. */
export const filesBackText = ({ items, placed }: Pick<AvalonFilesChanged, "items" | "placed">) => {
  if (!placed?.some((one) => one.renamed !== undefined)) return AS_THEY_WERE;
  return items.length === 1 ? ONE_RENAMED[items[0]!.kind] : SOME_RENAMED;
};

/** A card's line as an outside AI app reads it: words a model reads change only with their eval. */
export const filesBackForModel = (text: string | undefined) =>
  text !== undefined && RENAMED.has(text) ? AS_THEY_WERE : text;
