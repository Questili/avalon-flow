import type { Tool, Toolkit } from "effect/ai";
import type * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import type { LeadToolName } from "../lead/SharedTools.ts";
import { toolkitRegistration } from "../../mcp/McpHttpServer.ts";

export const registerToolkit = <Tools extends Record<string, Tool.Any>, E, R>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: McpToolAccess.HandlersLayer<Tools, E, R>,
) => toolkitRegistration(toolkit, handlers, { concise: true });

/** The transport checks this declaration even for tools that may only run in the owner's chat. */
export const registerLeadToolkit = <Tools extends Record<string, Tool.Any>, E, R>(
  toolkit: Toolkit.Toolkit<Tools> & Record<Exclude<keyof NoInfer<Tools>, LeadToolName>, never>,
  handlers: McpToolAccess.HandlersLayer<Tools, E, R>,
) => registerToolkit(toolkit, handlers);
