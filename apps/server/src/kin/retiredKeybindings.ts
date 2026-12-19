const RETIRED_KIN_KEYBINDING_COMMANDS = new Set(["kin.developer"]);

/** Removes Kin commands retired from the schema so upgraded hosts do not error on old keybindings.json files. */
export function stripRetiredKinKeybindings(
  entries: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> {
  return entries.filter(
    (entry) =>
      !(
        typeof entry === "object" &&
        entry !== null &&
        "command" in entry &&
        typeof entry.command === "string" &&
        RETIRED_KIN_KEYBINDING_COMMANDS.has(entry.command)
      ),
  );
}
