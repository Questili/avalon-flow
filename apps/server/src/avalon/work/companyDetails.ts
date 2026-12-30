import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonCompanyProfileInput,
  AvalonCompanyProfileSetInput,
} from "@t3tools/contracts/avalonFinance";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { keepLogo } from "../gendocs/brand.ts";
import { readProfile, setProfile, waitingOnCountry } from "./companyProfile.ts";
import { wakeRefused } from "./countryWake.ts";
import { asViewer, theOwner } from "./ownerWork.ts";
import { workFailure } from "./recordRows.ts";

export const companyProfile = Effect.fn("AvalonMoney.companyProfile")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCompanyProfileInput,
) {
  yield* theOwner(people, input.orgId, "company");
  return yield* readProfile(input.orgId);
}, workFailure);

/**
 * A new logo is the caller's own fresh upload: claimed, checked as an agent's would be, and
 * copied to the org's file; the claimed upload goes once the profile holds the copy.
 */
export const setCompanyProfile = Effect.fn("AvalonMoney.setCompanyProfile")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCompanyProfileSetInput,
  uploader?: PendingUploadOwner,
) {
  const person = yield* theOwner(people, input.orgId, "company");
  const { orgId, rev, logo: upload, ...fields } = input;
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const claimed =
    upload == null
      ? undefined
      : Option.isNone(store) || uploader === undefined
        ? yield* new AvalonChatError({
            reason: "unavailable",
            message: "Logos can't be saved here.",
          })
        : yield* store.value.claim([upload], uploader);
  const [file] = claimed?.attachments ?? [];
  if (upload != null && file === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "The logo didn't upload.",
    });
  const saved = yield* asViewer(
    person,
    Effect.gen(function* () {
      const logo =
        upload === null
          ? null
          : file === undefined
            ? undefined
            : (yield* keepLogo(orgId, { attachmentId: file.id, name: file.name })).logo;
      const before = yield* waitingOnCountry(orgId);
      const saved = yield* setProfile(
        orgId,
        { _tag: "person", personId: person.personId },
        { ...fields, ...(logo === undefined ? {} : { logo }) },
        rev,
      );
      // The save that chose a new company's country cleared its list: each on it is woken once.
      if (before.pending && saved.country !== null)
        yield* wakeRefused(orgId, before.waiting, saved.country, saved.homeCurrency);
      return saved;
    }),
    "company",
  ).pipe(
    Effect.tapError(() =>
      claimed === undefined || Option.isNone(store) ? Effect.void : store.value.release(claimed),
    ),
  );
  if (claimed !== undefined && Option.isSome(store) && upload != null) {
    yield* store.value.remove(claimed.attachments.map(({ id }) => id)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Avalon couldn't remove the claimed logo upload after saving the profile",
          {
            orgId,
            cause,
          },
        ),
      ),
    );
    yield* store.value.discardPending([upload]).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Avalon couldn't discard the pending logo upload after saving the profile",
          {
            orgId,
            cause,
          },
        ),
      ),
    );
  }
  return saved;
}, workFailure);
