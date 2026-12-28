import { AVALON_CHECK_CONNECTION } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { errorDisplayMessage, errorI18nMessage } from "@t3tools/client-runtime/errors";
import { shouldRetryThreadOutboxDelivery } from "@t3tools/client-runtime/state/thread-outbox";
import { msg, type M } from "gt-react-native";

const causeOf = (error: unknown) =>
  typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;

/** A host that answered with a status was reached, however its error is classed for retrying. */
const answered = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "httpStatus" in error &&
  error.httpStatus !== undefined;

/**
 * An upload that may be sent again, and the file its last attempt stopped on: a file that went
 * through the second time is never blamed for the one that didn't. `onSent` hears how many files
 * the attempt under way has sent, from none again when it starts over.
 */
export function avalonUploadAttempts<Sent>(
  attempt: (stopOn: (name: string) => void, sentOne: () => void) => Promise<Sent>,
  onSent: (sent: number) => void = () => {},
) {
  let stopped: string | null = null;
  let tries = 0;
  return {
    send: () => {
      const current = ++tries;
      let sent = 0;
      stopped = null;
      onSent(0);
      return attempt(
        (name) => {
          stopped ??= name;
        },
        () => {
          // A file of an attempt given up on can still land after the next one started.
          if (current === tries) onSent(++sent);
        },
      );
    },
    stoppedOn: () => stopped,
  };
}

/** Why an upload stopped: the connection only when it was that, else the file it stopped on. */
export function avalonUploadProblem(
  error: unknown,
  upload: { readonly connected: boolean; readonly name: string | null },
  m: M,
): string {
  const nothing = m(AVALON_FILES.uploadDropped);
  if (
    !upload.connected ||
    (shouldRetryThreadOutboxDelivery(error) && !answered(error) && !answered(causeOf(error)))
  )
    return `${nothing} ${m(AVALON_CHECK_CONNECTION)}`;
  // Only words written for a person: an unmarked error is the system's own.
  const said = errorI18nMessage(error) === undefined ? null : errorDisplayMessage(error, m);
  if (said !== null) return `${nothing} ${said}`;
  return upload.name === null
    ? m(AVALON_FILES.uploadFailed)
    : m(msg`Couldn't upload ${{ name: upload.name }}, so nothing was uploaded.`);
}
