import {
  avalonOwnerLevel,
  type AvalonAccessMeResult,
  type AvalonListDefinition,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import { mSource, type M } from "gt-i18n";

import { avalonIsBillToField } from "./avalonBillTo.ts";
import {
  AVALON_INVOICE_NUMBER_FIELD,
  avalonCreditNoteView,
  avalonIsCreditNote,
  avalonIsInvoice,
} from "./avalonInvoices.ts";
import {
  avalonListEntryView,
  avalonListFieldsForViewer,
  avalonListOpenToTeam,
  type AvalonListContext,
  type AvalonListFieldView,
} from "./avalonLists.ts";

/** An entry and its edit sheet must offer the same changes, even when access changes mid-edit. */
export function avalonListEntryControls(
  item: AvalonRecordDetail,
  def: AvalonListDefinition | null,
  context: AvalonListContext,
  me: Pick<AvalonAccessMeResult, "access" | "places" | "shell"> | null,
  mayUpdate: boolean,
  resolve: M = mSource,
) {
  const ownerLevel = avalonOwnerLevel(me?.access);
  const team = def !== null && avalonListOpenToTeam(def, me?.shell);
  // Someone on its project drafts it where the host says they may (Money and a draft).
  const onProject = item.project !== undefined && item.can?.edit === true;
  const creditNote = avalonIsCreditNote(item) ? avalonCreditNoteView(item) : null;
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
    ? avalonListEntryView(
        withoutMoney(item),
        avalonListFieldsForViewer(def, false),
        context,
        resolve,
      )
    : avalonListEntryView(item, def, context, resolve);
  const states =
    allowed && (ownerLevel || team)
      ? entry.states.filter(
          (choice) => choice.current || (item.can?.states.includes(choice.state) ?? ownerLevel),
        )
      : [];
  const canEditField = (field: AvalonListFieldView) =>
    canDraft &&
    !field.retired &&
    (canChange || field.type !== "file") &&
    !(creditNote !== null && field.key === "invoice") &&
    !(
      field.key === AVALON_INVOICE_NUMBER_FIELD &&
      (avalonIsInvoice(item) || creditNote !== null || item.list === "receipts")
    ) &&
    !(entry.billTo !== null && avalonIsBillToField(field.key) && !entry.billTo.editable);
  return { entry, ownerLevel, creditNote, canChange, canDraft, canEditField, states };
}

// A Money switch can arrive before the replacement record. Never offer its cached amount or files.
function withoutMoney(item: AvalonRecordDetail) {
  const { amount: _amount, balance: _balance, payments: _payments, files: _files, ...plain } = item;
  return plain;
}
