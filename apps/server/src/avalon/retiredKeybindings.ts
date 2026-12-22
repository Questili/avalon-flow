const RETIRED_AVALON_KEYBINDING_COMMANDS = new Set(["avalon.developer"]);

/** Removes Avalon commands retired from the schema so upgraded hosts do not error on old keybindings.json files. */
export function stripRetiredAvalonKeybindings(
  entries: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> {
  return entries.filter(
    (entry) =>
      !(
        typeof entry === "object" &&
        entry !== null &&
        "command" in entry &&
        typeof entry.command === "string" &&
        RETIRED_AVALON_KEYBINDING_COMMANDS.has(entry.command)
      ),
  );
}
