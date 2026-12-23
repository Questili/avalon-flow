// What a link lets whoever has it see and do, in one sentence, from the definition and never from its author.
import { takenBy, type C } from "../lang.ts";
import {
  capital,
  either,
  fieldWord,
  listed,
  manyOf,
  moveWord,
  oneOf,
  roleWord,
} from "../build/words.ts";
import { labelOf } from "../service/words.ts";
import type { Door } from "./doors.ts";

const some = (names: ReadonlyArray<string>, most = 6) =>
  names.length > most
    ? `${names.slice(0, most - 1).join(", ")} and ${names.length - most + 1} more`
    : listed(names);
const called = (c: C, kind: string, names: ReadonlyArray<string>) =>
  some(names.map((name) => (name === "stage" ? "where it stands" : fieldWord(c.def, kind, name))));
const an = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;

/** What its page is headed and its button in the app says. */
export const doorLabel = (c: C, door: Door) =>
  door.words === undefined
    ? labelOf(door.kind, { words: { one: oneOf(c.def, door.kind) } })
    : labelOf(door.name, { words: door.words });

export const doorSays = (c: C, door: Door): string => {
  const one = oneOf(c.def, door.kind);
  if (door.adds)
    return `Anyone with the link can send ${an(one)}: ${called(c, door.kind, door.show)}.`;
  const lists = door.lists.map(
    ({ kind, show }) => `its ${manyOf(c.def, kind)} (${called(c, kind, show)})`,
  );
  const does = door.does.map((move) => `“${capital(moveWord(c.def, door.kind, move))}”`);
  const files = door.does.some((move) =>
    takenBy(c.kinds[door.kind]!, move).some(
      (name) => c.kinds[door.kind]!.fields[name]?.d.type === "file",
    ),
  );
  return [
    `Whoever has the link sees one ${one}: ${called(c, door.kind, door.show)}`,
    ...(lists.length ? [`, with ${listed(lists)}`] : []),
    ...(does.length ? [`. They can tap ${either(does)}${files ? " and send files" : ""}`] : []),
    ".",
  ].join("");
};
export const makersSay = (door: Door) =>
  `${listed(["Owners", ...door.by.map(roleWord)])} make them.`;
