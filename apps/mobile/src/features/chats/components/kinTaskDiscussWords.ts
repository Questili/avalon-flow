import { part, plural, type useGT } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/** A task's Discuss card, its picker, its pinned task and its unread pill, in the reader's language. */
export const kinTaskDiscussWords = (gt: GT) => ({
  title: gt({ context: "heading: talk a task over with its people" })`Discuss`,
  noMessages: gt`No messages yet.`,
  join: gt`You're not in this chat yet. Opening it adds you.`,
  dropped: gt`This task was dropped, so its chat is read only.`,
  solo: gt`Only you are on this task. Pick who to talk it over with.`,
  pickTitle: gt({ context: "sheet title: who to discuss a task with" })`Discuss with`,
  yourAgent: gt`Your agent`,
  teammates: gt`Teammates`,
  noTeammates: gt`Nobody else is on the team yet.`,
  notOpened: gt`The chat didn't open.`,
  taskChats: gt`Task chats`,
  taskChat: gt`Task chat`,
  openTask: gt`Opens the task`,
  openChat: gt`Opens the chat`,
  lostDraft: gt`You can no longer see that chat. What you were writing is copied.`,
  /** "Start a chat with Priya and Daniel": who a task's chat would hold besides the reader. */
  start: (names: ReadonlyArray<string>) => {
    const [first, second] = names;
    if (first === undefined)
      return gt({ context: "row: start a task's chat, before anyone is named" })`Start a chat`;
    if (second === undefined) return gt`Start a chat with ${{ first }}`;
    if (names.length === 2) return gt`Start a chat with ${{ first }} and ${{ second }}`;
    const count = names.length - 1;
    return gt`${plural(
      { count },
      {
        one: part`Start a chat with ${{ first }} and ${{ count }} other`,
        other: part`Start a chat with ${{ first }} and ${{ count }} others`,
      },
    )}`;
  },
  /** Who a task's chat holds: "You and Priya", "You, Priya and Daniel"; without "You" when not in it. */
  members: (names: ReadonlyArray<string>, withYou: boolean) => {
    const [first, second] = names;
    if (first === undefined) return withYou ? gt`Just you` : null;
    const count = names.length - 1;
    if (withYou) {
      if (second === undefined) return gt`You and ${{ first }}`;
      if (names.length === 2) return gt`You, ${{ first }} and ${{ second }}`;
      return gt`${plural(
        { count },
        {
          one: part`You, ${{ first }} and ${{ count }} other`,
          other: part`You, ${{ first }} and ${{ count }} others`,
        },
      )}`;
    }
    if (second === undefined) return first;
    if (names.length === 2) return gt`${{ first }} and ${{ second }}`;
    return gt`${plural(
      { count },
      {
        one: part`${{ first }} and ${{ count }} other`,
        other: part`${{ first }} and ${{ count }} others`,
      },
    )}`;
  },
  unread: (count: number) =>
    gt`${plural(
      { count },
      {
        one: part`${{ count }} unread message`,
        other: part`${{ count }} unread messages`,
      },
    )}`,
});

export type KinTaskDiscussWords = ReturnType<typeof kinTaskDiscussWords>;
