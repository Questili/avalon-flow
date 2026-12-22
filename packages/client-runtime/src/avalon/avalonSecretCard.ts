import { msg, type M } from "gt-i18n";

/** What a company chat's secret card carries beside T3's request. */
export type AvalonSecretCardExtra = {
  /** A file the agent's reply reads, deleted when the reply ends, else by T3's 24-hour hourly sweep. */
  readonly lifetime?: "reply" | undefined;
  /** A value Avalon Flow uses once itself, never handed to the agent (`avalon_connection_key`). */
  readonly use?: { readonly kind: "connection_key"; readonly label: string } | undefined;
};

/** A company card's short label, where T3's own would name the wrong lifetime or reader. */
export const avalonSecretLabel = (
  item: AvalonSecretCardExtra & { readonly delivery?: string | undefined },
  resolve: M,
) => {
  if (item.use !== undefined) return resolve(msg("Hidden from agent"));
  if (item.lifetime !== "reply" || item.delivery !== "file") return undefined;
  return resolve(msg("Agent access for this reply"));
};

/** A company card's words: T3's 24 hours and "the agent can read" aren't true for it. */
export const avalonSecretNote = (
  item: AvalonSecretCardExtra & {
    readonly delivery?: string | undefined;
    readonly fields?: unknown;
  },
  when: "pending" | "answered",
  resolve: M,
) => {
  if (item.use !== undefined)
    return resolve(
      msg`Used once to replace ${{ connection: item.use.label }}'s key. Not stored in chat.`,
    );
  if (item.lifetime !== "reply" || item.delivery !== "file") return undefined;
  const several = item.fields !== undefined;
  if (when === "pending")
    return several
      ? resolve(
          msg(
            "Goes into files on the company's computer for this reply, deleted when it ends or within 25 hours. Not shown in chat.",
          ),
        )
      : resolve(
          msg(
            "Goes into a file on the company's computer for this reply, deleted when it ends or within 25 hours. Not shown in chat.",
          ),
        );
  return several
    ? resolve(
        msg(
          "Saved to files on the company's computer for that reply, deleted when it ends or within 25 hours. Not shown in chat.",
        ),
      )
    : resolve(
        msg(
          "Saved to a file on the company's computer for that reply, deleted when it ends or within 25 hours. Not shown in chat.",
        ),
      );
};
