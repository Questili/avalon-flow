/** Gives every `KIN_X` setting its `AVALON_X` name. One already set under the new name wins. */
export const adoptKinEnvironment = (env: NodeJS.ProcessEnv) => {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("KIN_")) continue;
    env[name.replace("KIN_", "AVALON_")] ??= value;
    // Agents' environments drop secrets by their new name alone.
    delete env[name];
  }
};
