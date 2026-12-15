import {
  kinOwnerLevel,
  type KinAccessMeResult,
  type KinListDefinition,
  type KinRecordDetail,
} from "@t3tools/contracts";
import { mFallback, type M } from "gt-i18n";

import { kinIsBillToField } from "./kinBillTo.ts";
import {
  KIN_INVOICE_NUMBER_FIELD,
  kinCreditNoteView,
  kinIsCreditNote,
  kinIsInvoice,
} from "./kinInvoices.ts";
import {
  kinListEntryView,
  kinListFieldsForViewer,
  kinListOpenToTeam,
  type KinListContext,
  type KinListFieldView,
} from "./kinLists.ts";

/** An entry and its edit sheet must offer the same changes, even when access changes mid-edit. */
export function kinListEntryControls(
  item: KinRecordDetail,
  def: KinListDefinition | null,
  context: KinListContext,
  me: Pick<KinAccessMeResult, "access" | "places" | "shell"> | null,
  mayUpdate: boolean,
  resolve: M = mFallback,
) {
  const ownerLevel = kinOwnerLevel(me?.access);
  const team = def !== null && kinListOpenToTeam(def, me?.shell);
  // Someone on its project drafts it where the host says they may (Money and a draft).
  const onProject = item.project !== undefined && item.can?.edit === true;
  const creditNote = kinIsCreditNote(item) ? kinCreditNoteView(item) : null;
  const allowed =
    mayUpdate &&
    me !== null &&
    def !== null &&
    (creditNote === null || creditNote.state === "draft");
  // Older hosts have no per-entry permissions. Never infer a new team grant from that absence.
  const canChange = allowed && ownerLevel && (item.can?.party ?? true);
  const canDraft = allowed && (ownerLevel || onProject || team) && (item.can?.edit ?? ownerLevel);

  // A list definition includes private fields even when the host withholds their values.
  const restricted = def?.team === true && !ownerLevel && me?.places?.money !== true;
  const entry = restricted
    ? kinListEntryView(withoutMoney(item), kinListFieldsForViewer(def, false), context, resolve)
    : kinListEntryView(item, def, context, resolve);
  const states =
    allowed && (ownerLevel || team)
      ? entry.states.filter(
          (choice) => choice.current || (item.can?.states.includes(choice.state) ?? ownerLevel),
        )
      : [];
  const canEditField = (field: KinListFieldView) =>
    canDraft &&
    !field.retired &&
    (canChange || field.type !== "file") &&
    !(creditNote !== null && field.key === "invoice") &&
    !(
      field.key === KIN_INVOICE_NUMBER_FIELD &&
      (kinIsInvoice(item) || creditNote !== null || item.list === "receipts")
    ) &&
    !(entry.billTo !== null && kinIsBillToField(field.key) && !entry.billTo.editable);
  return { entry, ownerLevel, creditNote, canChange, canDraft, canEditField, states };
}

// A Money switch can arrive before the replacement record. Never offer its cached amount or files.
function withoutMoney(item: KinRecordDetail) {
  const { amount: _amount, balance: _balance, payments: _payments, files: _files, ...plain } = item;
  return plain;
}
