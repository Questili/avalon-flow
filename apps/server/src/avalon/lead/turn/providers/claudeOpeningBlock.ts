import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseGoalCommand } from "@t3tools/contracts/orchestrationV2";

import type { LeadingBlock } from "../../../host/cacheSessions.ts";
import { TURN_DIVIDER } from "../../context/constants.ts";

const DIVIDER_SPLIT = `\n\n${TURN_DIVIDER}\n\n`;

const splitStandingPrefix = (text: string) => {
  const index = text.indexOf(DIVIDER_SPLIT);
  if (index <= 0) return undefined;
  return {
    standing: text.slice(0, index),
    turn: text.slice(index + 2),
  };
};

export function cachedOpeningPrompt(block: LeadingBlock | undefined, resume: string | undefined) {
  if (block === undefined || resume !== undefined) return undefined;
  return () => {
    let firstBlock: LeadingBlock | undefined = block;
    return (offered: SDKUserMessage): SDKUserMessage => {
      if (firstBlock === undefined) return offered;
      const { content } = offered.message;
      // A /goal must stay an opening string; the session's rules wait.
      if (typeof content === "string" && parseGoalCommand({ text: content }) !== null)
        return offered;
      const leading = firstBlock;
      firstBlock = undefined;
      if (typeof content === "string") {
        const split = splitStandingPrefix(content);
        return {
          ...offered,
          message: {
            ...offered.message,
            content:
              split === undefined
                ? [leading, { type: "text" as const, text: content }]
                : [
                    leading,
                    {
                      type: "text" as const,
                      text: split.standing,
                      cache_control: leading.cache_control,
                    },
                    { type: "text" as const, text: split.turn },
                  ],
          },
        };
      }
      const splitIndex = content.findIndex(
        (part) => part.type === "text" && splitStandingPrefix(part.text) !== undefined,
      );
      if (splitIndex === -1) {
        return {
          ...offered,
          message: {
            ...offered.message,
            content: [leading, ...content],
          },
        };
      }
      const target = content[splitIndex];
      const split = target?.type === "text" ? splitStandingPrefix(target.text) : undefined;
      if (split === undefined) {
        return {
          ...offered,
          message: {
            ...offered.message,
            content: [leading, ...content],
          },
        };
      }
      return {
        ...offered,
        message: {
          ...offered.message,
          content: [
            leading,
            {
              type: "text" as const,
              text: split.standing,
              cache_control: leading.cache_control,
            },
            ...content.map((part, index) =>
              index === splitIndex && part.type === "text" ? { ...part, text: split.turn } : part,
            ),
          ],
        },
      };
    };
  };
}
