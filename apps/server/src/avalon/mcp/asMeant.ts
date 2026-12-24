/** By tool, the names agents reach for and the one name the tool documents. */
const MEANT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  avalon_chat_search: { query: "text" },
  avalon_github_read: { query: "search", startLine: "line" },
  docs_search: { query: "text" },
  memory_read: { path: "id" },
  memory_search: { query: "text" },
  message_replace: { text: "body" },
};

/**
 * Rewrites a call's arguments, before they are checked, where only one thing can be meant. An
 * argument given under both names stays, so the tool still refuses it.
 */
export const asMeant = (tool: string, args: Record<string, unknown>) => {
  // It answers with the lines it read as from and to; asked back, those are lines, not bytes.
  if (tool === "avalon_github_read" && args.line === undefined) {
    if (args.to !== undefined && args.from !== undefined) {
      args.line = args.from;
      delete args.from;
      delete args.to;
    } else if (args.startLine !== undefined) delete args.endLine;
  }
  for (const [said, name] of Object.entries(MEANT[tool] ?? {})) {
    if (args[said] === undefined || args[name] !== undefined) continue;
    args[name] = args[said];
    delete args[said];
  }
  if (tool === "doc_read" && typeof args.section === "string" && args.sections === undefined) {
    args.sections = [args.section];
    delete args.section;
  }
};

const sameRepo = (said: unknown, repo: string) =>
  typeof said === "string" && said.trim().toLowerCase() === repo.toLowerCase();

/** The same for the pull request a review turn is for: a review says it, its diff doesn't. */
export const asMeantForPull = (
  tool: string,
  args: Record<string, unknown>,
  pull: { readonly repo: string; readonly number: number },
) => {
  const { repo, number } = args;
  const same =
    (repo === undefined || sameRepo(repo, pull.repo)) &&
    (number === undefined || number === pull.number);
  if (!same) return;
  if (tool === "avalon_github_review") {
    args.repo = pull.repo;
    args.number = pull.number;
  }
  if (tool === "avalon_github_diff") {
    delete args.repo;
    delete args.number;
  }
};
