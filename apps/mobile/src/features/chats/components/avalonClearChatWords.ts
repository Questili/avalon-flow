import { part, plural, type useGT } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/**
 * Clearing a group's chat, in the reader's language: the same English as the shared
 * `avalonClearChat` copy (a test holds them together), which web also reads.
 */
export const avalonClearChatWords = (gt: GT) => ({
  action: gt`Clear chat`,
  title: gt`Clear this chat?`,
  done: gt`Chat cleared`,
  /** The files a clear leaves because a doc uses them; null when it leaves none. */
  kept: (keptFiles: number | undefined) =>
    keptFiles === undefined || keptFiles === 0
      ? null
      : gt`${plural(
          { keptFiles },
          {
            one: "1 file stays because a document uses it.",
            other: part`${{ keptFiles }} files stay because documents use them.`,
          },
        )}`,
  /** What clearing a group's chat does, before the tap; pins aren't counted on this screen. */
  body(keptFiles: number | undefined) {
    const kept = this.kept(keptFiles);
    const said = `${gt`This deletes every message here for good, and unpins anything pinned here.`} ${gt`What the agents remember is kept, except quotes from these messages. Older copies of those quotes stay in your memory repository's history on GitHub.`}`;
    return kept === null ? said : `${said} ${kept}`;
  },
});

/** Deleting a group, in the reader's language (the shared English is `AVALON_GROUP_FORM.closeDetail`). */
export const avalonDeleteGroupDetail = (gt: GT) =>
  gt`The group closes for everyone in it. This can't be undone.`;

/**
 * Removing someone from a group, in the reader's language (the shared English is
 * `AVALON_GROUP_FORM.removeDetail`). `returns` is false for an agent the group can't take back.
 */
export const avalonRemoveMemberWords = (
  gt: GT,
  input: {
    readonly name: string;
    readonly group: string;
    readonly agent: boolean;
    readonly returns: boolean;
  },
) => {
  const { name, group } = input;
  return {
    title: gt`Remove ${{ name }} from ${{ group }}?`,
    message: !input.agent
      ? gt`${{ name }} stops seeing this group and its files. You can add them back any time.`
      : input.returns
        ? gt`${{ name }} stops answering here. You can add it back any time.`
        : gt`${{ name }} can't be added back to this group.`,
    confirmText: gt`Remove ${{ name }}`,
  };
};
