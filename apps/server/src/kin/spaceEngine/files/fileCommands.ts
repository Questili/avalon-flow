import { kindOfId } from "../engine.ts";
import type { C } from "../lang.ts";

type With = Readonly<Record<string, unknown>>;
/** A command as the store takes it or as a screen sends it. */
export type FileCmd =
  | {
      readonly do: "add";
      readonly kind: string;
      readonly as?: string | undefined;
      readonly with: With;
    }
  | {
      readonly do: "edit" | "move" | "reverse";
      readonly id: string;
      readonly with?: With | undefined;
    };

/** Each command with the kind of record it is for, a "$name" of an earlier one too. */
const withKinds = <T extends FileCmd>(commands: ReadonlyArray<T>) => {
  const names = new Map<string, string>();
  return commands.map((command) => {
    const kind =
      command.do === "add" ? command.kind : (names.get(command.id) ?? kindOfId(command.id));
    if (command.do === "add" && command.as !== undefined) names.set(`$${command.as}`, kind);
    return { command, kind, given: ("with" in command && command.with) || {} };
  });
};

const isFile = (c: C, kind: string, field: string) => {
  const type = c.kinds[kind]?.fields[field]?.ty.t;
  return type === "file" || type === "files";
};

/** Every file these commands put in a file field, by the command that does and its record's id. */
export const filesIn = (c: C, commands: ReadonlyArray<FileCmd>) =>
  withKinds(commands).flatMap(({ command, kind, given }, step) => {
    const record = command.do === "add" ? "" : command.id;
    return Object.entries(given).flatMap(([field, value]) =>
      isFile(c, kind, field)
        ? [value]
            .flat()
            .flatMap((file) =>
              typeof file === "string" && file !== "" ? [{ step, record, kind, field, file }] : [],
            )
        : [],
    );
  });

/** The same commands, with files called what `ids` calls them. */
export const withFiles = <T extends FileCmd>(
  c: C,
  commands: ReadonlyArray<T>,
  ids: ReadonlyMap<string, string>,
): ReadonlyArray<T> =>
  withKinds(commands).map(({ command, kind, given }) => {
    if (!("with" in command) || command.with === undefined) return command;
    const put = (value: unknown) => (typeof value === "string" ? (ids.get(value) ?? value) : value);
    const next = Object.entries(given).map(([field, value]) => [
      field,
      !isFile(c, kind, field)
        ? value
        : Array.isArray(value)
          ? [...new Set(value.map(put))]
          : put(value),
    ]);
    return { ...command, with: Object.fromEntries(next) };
  });

/** The Space each of these files goes to: that of the first record it is put on. */
export const spacesFor = (c: C, commands: ReadonlyArray<FileCmd>, keys: ReadonlySet<string>) => {
  const found = new Map<string, string>();
  for (const { file, kind } of filesIn(c, commands))
    if (keys.has(file) && !found.has(file)) found.set(file, c.kinds[kind]!.space);
  return found;
};
