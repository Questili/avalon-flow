import * as Schema from "effect/Schema";

import type { MailMessage } from "../connections/MailProvider.ts";
import { guardMailText, redactMailSecrets } from "../connections/mailSecretGuard.ts";
import { cutLine, cutText } from "../text.ts";

const MAIL_CHARS = 6_000;
export const WITHHELD_MAIL = "[sign-in or security mail, contents withheld]";

/** One mail as the helper reads it: what `mail_read_thread` would show the agent. */
export type DigestMail = {
  readonly mail: number;
  readonly from: string | null;
  readonly date: string | null;
  readonly subject: string | null;
  readonly text: string | null;
  readonly attachments: ReadonlyArray<string>;
};

/** `DigestMail` as a small model is sent it. */
export const DigestMailFields = {
  mail: Schema.Number,
  from: Schema.NullOr(Schema.String),
  date: Schema.NullOr(Schema.String),
  subject: Schema.NullOr(Schema.String),
  text: Schema.NullOr(Schema.String),
  attachments: Schema.Array(Schema.String),
};

/** One line of the helper's text: no sign-in code or link, and no newline to forge another mail. */
export const helperLine = (text: string, chars: number) =>
  cutLine(redactMailSecrets(text.slice(0, chars * 4)).text, chars);

/** A held mail as the guard leaves it: a sign-in mail's body never reaches the helper. */
export const guardedMail = (message: MailMessage, thread: ReadonlyArray<MailMessage>) => {
  const firstSubject = thread[0]?.subject;
  const guarded = guardMailText(
    message.subject ?? "",
    message.body?.text || message.preview || "",
    firstSubject === undefined || firstSubject === null
      ? undefined
      : { alternateSubject: firstSubject },
  );
  return {
    subject: guarded.subject,
    text: guarded.withheld
      ? WITHHELD_MAIL
      : cutText(guarded.text, MAIL_CHARS, {
          boundary: "codeUnit",
          mark: (omitted) => `\n[cut: ${omitted} more characters]`,
        }),
  };
};
