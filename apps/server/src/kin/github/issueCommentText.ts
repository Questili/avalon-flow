import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { signed } from "./agentMark.ts";

const markdown = unified().use(remarkParse).use(remarkGfm);
const MAX_COMMENT = 2_000;

// Words under eval: change them only with the triage cases.
const COMMENT_RULE = {
  links: (repo: string) => `Avalon Flow posts links only into ${repo} on GitHub.`,
  image: "Avalon Flow does not post images.",
  html: "Avalon Flow does not post raw HTML.",
  slash: "Avalon Flow does not post lines starting with /.",
  length: "Avalon Flow posts at most 2,000 characters.",
  empty: "Avalon Flow needs a comment body.",
  mention: (names: ReadonlyArray<string>) =>
    `Avalon Flow does not mention ${names.join(", ")} in a public triage comment; reword without the @mention. Nothing was posted.`,
};

const intoRepo = (value: string, repo: string) => {
  if (!/^https:\/\//i.test(value)) return false;
  const url = URL.parse(value);
  if (
    url === null ||
    url.origin !== "https://github.com" ||
    url.username !== "" ||
    url.password !== "" ||
    /%2f|%5c|%25/i.test(url.pathname)
  )
    return false;
  const path = url.pathname.toLowerCase();
  const root = `/${repo.toLowerCase()}`;
  return path === root || path.startsWith(`${root}/`);
};

type Markdown = ReturnType<typeof markdown.parse>;
type Node = Markdown | Markdown["children"][number];
const markdownNodes = (tree: Markdown) => {
  const pending: Node[] = [tree];
  const nodes: Node[] = [];
  while (pending.length > 0) {
    const node = pending.pop()!;
    nodes.push(node);
    if ("children" in node) {
      for (let i = node.children.length - 1; i >= 0; i -= 1) pending.push(node.children[i]!);
    }
  }
  return nodes;
};

const inlineText = (node: Node): string => {
  switch (node.type) {
    case "text":
      return node.value;
    case "emphasis":
    case "strong":
    case "delete":
    case "link":
    case "linkReference":
      return node.children.map(inlineText).join("");
    default:
      return " ";
  }
};

const unlistedMentions = (value: string, people: ReadonlySet<string>) => {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const [, , login] of value.matchAll(/(^|[^\w])@([A-Za-z0-9-]+(?:\/[\w.-]+)?)/g)) {
    const lower = login!.toLowerCase();
    if (people.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    found.push(`@${login}`);
  }
  return found;
};

type CommentText = { readonly body: string } | { readonly refusal: string };

export const issueCommentText = (
  input: string,
  agentName: string,
  repo: string,
  people: ReadonlySet<string> | undefined,
  limited: boolean,
): CommentText => {
  let body = input;
  for (;;) {
    const stripped = body.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
    if (stripped === body) break;
    body = stripped;
  }
  body = body.trimEnd();
  if (body.trim() === "") return { refusal: COMMENT_RULE.empty };
  if (limited && Array.from(body).length > MAX_COMMENT) return { refusal: COMMENT_RULE.length };
  if (people !== undefined) {
    const nodes = markdownNodes(markdown.parse(body));
    const mentions: string[] = [];
    const seenMentions = new Set<string>();
    for (const node of nodes) {
      if (node.type === "html") return { refusal: COMMENT_RULE.html };
      if (node.type === "image" || node.type === "imageReference")
        return { refusal: COMMENT_RULE.image };
      if ((node.type === "link" || node.type === "definition") && !intoRepo(node.url, repo))
        return { refusal: COMMENT_RULE.links(repo) };
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) continue;
      if (node.type !== "text") continue;
      for (const match of node.value.matchAll(/\b([\w.-]+\/[\w.-]+)#\d+/g)) {
        if (match[1]?.toLowerCase() !== repo.toLowerCase())
          return { refusal: COMMENT_RULE.links(repo) };
      }
      for (const match of body
        .slice(start, end)
        .matchAll(/(?:^|[^\w])(?:@|&#0*64;?|&#x0*40;?|&commat;)([\w-]+(?:\/[\w-]+)?)/gi)) {
        const login = match[1]!;
        const lower = login.toLowerCase();
        if (people.has(lower) || seenMentions.has(lower)) continue;
        seenMentions.add(lower);
        mentions.push(`@${login}`);
      }
    }
    if (/^[^\S\r\n]*\//m.test(body)) return { refusal: COMMENT_RULE.slash };
    if (mentions.length > 0) return { refusal: COMMENT_RULE.mention(mentions) };
  }
  const posted = signed(body, agentName);
  if (limited && Array.from(posted).length > MAX_COMMENT) return { refusal: COMMENT_RULE.length };
  if (people !== undefined) {
    // After parsing, a backtick inside a text node is literal, not protection from a mention.
    for (const node of markdownNodes(markdown.parse(posted))) {
      const value =
        node.type === "text"
          ? node.value
          : node.type === "paragraph" || node.type === "heading" || node.type === "tableCell"
            ? node.children.map(inlineText).join("")
            : "";
      const found = unlistedMentions(value, people);
      if (found.length > 0) return { refusal: COMMENT_RULE.mention(found) };
    }
  }
  return { body: posted };
};
