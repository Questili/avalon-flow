import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonCompanyProfileInput,
  AvalonCompanyProfileSetInput,
} from "@t3tools/contracts/avalonFinance";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";

import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { keepLogo } from "../gendocs/brand.ts";
import { askingOwner, saveChanges, saveDetails } from "./companyChange.ts";
import { profileAt } from "./companyHistory.ts";
import { type ProfilePatch, readProfile } from "./companyProfile.ts";
import { asViewer, theOwner } from "./ownerWork.ts";
import { workFailure } from "./recordRows.ts";

export const companyProfile = Effect.fn("AvalonMoney.companyProfile")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCompanyProfileInput,
) {
  yield* theOwner(people, input.orgId, "company");
  return yield* readProfile(input.orgId);
}, workFailure);

type Fields = Omit<ProfilePatch, "logo">;
const changedSince = (now: number) =>
  new AvalonChatError({
    reason: "conflict",
    message: `The company profile changed since you read it; it is at revision ${now} now.`,
  });
/**
 * What a form read at an older revision changes itself, so two people changing different details
 * both keep theirs. The same detail changed by both is the later one's to look at again.
 */
const sinceRead = Effect.fn("AvalonMoney.sinceRead")(function* (
  orgId: AvalonOrgId,
  given: Fields,
  rev: number,
) {
  const current = yield* readProfile(orgId);
  if (current.rev === rev) return given;
  const read = yield* profileAt(orgId, rev);
  if (read === undefined) return yield* changedSince(current.rev);
  const same = (a: unknown, b: unknown) => Equal.equals(a ?? null, b ?? null);
  /** Only what differs from what they read, or undefined where someone else changed that too. */
  const own = (given: object, read: object, now: object): Record<string, unknown> | undefined => {
    const mine: Record<string, unknown> = {};
    for (const [name, wants] of Object.entries(given)) {
      const [had, has] = [Reflect.get(read, name), Reflect.get(now, name)];
      if (wants === undefined || same(wants, had) || same(wants, has)) continue;
      if (name === "bank" || name === "brand") {
        const inner = own(wants, had, has);
        if (inner === undefined) return undefined;
        mine[name] = inner;
      } else if (name === "holidays") {
        const days = (all: Fields["holidays"]) =>
          Object.fromEntries((all ?? []).map((one) => [one.day, one.name]));
        const [before, after] = [days(had), days(has)];
        const inner = own(
          { ...Object.fromEntries(Object.keys(before).map((day) => [day, null])), ...days(wants) },
          before,
          after,
        );
        if (inner === undefined) return undefined;
        mine[name] = Object.entries({ ...after, ...inner }).flatMap(([day, called]) =>
          called === null ? [] : [{ day, name: called }],
        );
      } else if (same(had, has)) mine[name] = wants;
      else return undefined;
    }
    return mine;
  };
  return (own(given, read, current) as Fields | undefined) ?? (yield* changedSince(current.rev));
});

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
  const { orgId, rev, logo: upload, ...given } = input;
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
      const fields = yield* sinceRead(orgId, given, rev);
      const patch = { ...fields, ...(logo === undefined ? {} : { logo }) };
      const { result, waiting } = yield* askingOwner(
        { orgId, by: person.personId },
        saveDetails(orgId, person.personId, patch),
        (changes) => saveChanges(orgId, person.personId, changes),
      );
      if (Option.isSome(result)) return result.value;
      return {
        ...(yield* readProfile(orgId)),
        ...(waiting > 0 ? { waitsForOwner: true as const } : {}),
      };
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
