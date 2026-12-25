import { shortHash } from "../../shortHash.ts";
import { fold } from "../../work/nameMatch.ts";
import { amountsPrinted } from "./amounts.ts";
import type { FeedMail } from "./readMail.ts";
import { monthsNamed } from "./readMeaning.ts";

/**
 * Whoever pays writes the remark, so a balance beside a payment never counts. One in a mail about
 * nothing else counts when every word of that mail is one an owner said yes to: the words of a payment,
 * and whatever its payer wrote, make it another mail.
 */
type Words = Pick<FeedMail, "subject" | "text">;

/** Every word of a mail, without its figures and months, which are new each time. */
export const wordingOf = ({ subject, text }: Words) =>
  shortHash(
    `${subject}\n${text}`
      .split(/\s+/u)
      .filter((word) => !/\d/u.test(word))
      .map(fold)
      .filter((word) => word !== "" && monthsNamed(word) === undefined)
      .join(" "),
    24,
  );

/** Whether this balance is the one amount the mail prints. */
export const isOnlyAmount = ({ subject, text }: Words, balance: string) => {
  const [figure = ""] = /\d(?:[\d.,'’\s]*\d)?/u.exec(balance) ?? [];
  return (
    amountsPrinted(text, subject) === 1 &&
    amountsPrinted(text.replace(figure, ""), subject.replace(figure, "")) === 0
  );
};
