import { msg, type M } from "gt-i18n";

/**
 * A company chat's secret card: its file is deleted when the agent's reply ends
 * (`KinReplyBridge.settleLine`), so the card must not promise T3's 24 hours.
 */
export const kinReplyFileNote = (
  item: { readonly fields?: unknown; readonly lifetime?: "reply" | undefined },
  when: "pending" | "answered",
  resolve: M,
) => {
  if (item.lifetime !== "reply") return undefined;
  const several = item.fields !== undefined;
  if (when === "pending")
    return several
      ? resolve(
          msg(
            "Goes into files on the company's computer, deleted when this reply ends. Not shown in chat.",
          ),
        )
      : resolve(
          msg(
            "Goes into a file on the company's computer, deleted when this reply ends. Not shown in chat.",
          ),
        );
  return several
    ? resolve(
        msg("In files on the company's computer, deleted when the reply ends. Not shown in chat."),
      )
    : resolve(
        msg("In a file on the company's computer, deleted when the reply ends. Not shown in chat."),
      );
};
