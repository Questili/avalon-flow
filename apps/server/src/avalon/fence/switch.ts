/** The owner's switch for the agent sandbox, as set in the host's environment (`service.env`). */
export const agentFenceToggle = (env: NodeJS.ProcessEnv) =>
  env.AVALON_AGENT_FENCE?.trim().toLowerCase() ?? "";

/** Only `AVALON_AGENT_FENCE=on` turns the sandbox on; anything else leaves it off. */
export const agentFenceSwitchedOn = (env: NodeJS.ProcessEnv) => agentFenceToggle(env) === "on";
